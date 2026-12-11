begin;

create function nuet_private.vocab_practice_state(learning_status text, seen_count integer) returns text
language sql immutable set search_path=''
return coalesce(learning_status,case when seen_count is null then 'new' else 'still_learning' end);

grant execute on function nuet_private.vocab_practice_state(text,integer) to nuet_rpc_owner;
grant create on schema nuet_private, nuet_api to nuet_rpc_owner;

-- Apply the optional filter before ranking and fixing the existing revision pins.
create function nuet_private.issue_vocab(mode text,minutes integer,request_id uuid,legacy boolean,practice_states text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; rules nuet_private.plan_features; plan nuet_private.plan_versions; current_session nuet_private.vocabulary_sessions%rowtype;
  new_session_id uuid:=gen_random_uuid(); lease uuid; started timestamptz; item_ids uuid[]; word_ids uuid[]; due_flags boolean[];
  prior jsonb; payload jsonb:=jsonb_build_array(mode,minutes); max_items integer;
begin
  actor:=nuet_private.active_actor();
  if mode is null or mode not in ('mixed','cards','context','review') or minutes is null or minutes not in (5,10)
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  if practice_states is not null then
    if mode <> 'context' or legacy or cardinality(practice_states) not between 1 and 5
       or array_position(practice_states,null) is not null
       or not practice_states <@ array['new','still_learning','known','learned','needs_review']
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    select payload || jsonb_build_array(to_jsonb(array_agg(distinct state order by state))) into payload
    from unnest(practice_states) as selected(state);
  end if;
  prior:=nuet_private.request_replay(actor,'vocab_start',request_id,payload);
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||actor::text,0));
  perform nuet_private.active_actor();
  if prior is not null then
    current_session:=nuet_private.lock_vocab_session((prior->>'id')::uuid,actor);
    return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id);
  end if;
  current_session:=nuet_private.lock_vocab_session(null,actor);
  if current_session.status='open' then return nuet_private.failure(
    'ACTIVE_SESSION',request_id,jsonb_build_object('sessionId',current_session.id)); end if;
  started:=clock_timestamp();
  plan:=nuet_private.current_plan(actor,started);
  select * into rules from nuet_private.plan_features f where f.plan_version_id=plan.id and f.feature_code='vocab';
  if not found or not rules.enabled or not coalesce(rules.config->'minutes'@>jsonb_build_array(minutes),false)
  then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
  if not legacy and plan.code='free' and mode='context' then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
  max_items:=least(50,coalesce((rules.config->>'maxItems')::integer,minutes*4));
  select array_agg(candidate.id order by candidate.urgency,candidate.due_at,candidate.order_key,candidate.id),
    array_agg(candidate.word_id order by candidate.urgency,candidate.due_at,candidate.order_key,candidate.id),
    array_agg(candidate.urgency in (0,1) order by candidate.urgency,candidate.due_at,candidate.order_key,candidate.id)
  into item_ids,word_ids,due_flags from (
    select v.id,v.word_id,p.due_at,hashtextextended(v.word_id::text||new_session_id::text,0) as order_key,
      case when p.due_at<=started then 0 when p.word_id is null then 1 else 2 end as urgency
    from nuet_private.words w join nuet_private.word_versions v on v.id=w.live_version_id and v.immutable_at is not null
    left join nuet_private.vocabulary_progress p on p.account_id=actor and p.word_id=w.id and p.semantic_epoch=v.semantic_epoch
    where w.status='published' and (rules.eligibility_scope='all_published' or v.access_tier='free')
      and (mode<>'review' or p.due_at<=started)
      and (practice_states is null or nuet_private.vocab_practice_state(
        coalesce(p.learning_status,nuet_private.vocab_learning_status(p.recall_known,p.last_context_correct)),
        p.seen_count)=any(practice_states))
    order by urgency,p.due_at,order_key,v.id limit max_items
  ) candidate;
  if item_ids is null then return nuet_private.failure('INSUFFICIENT_POOL',request_id,jsonb_build_object('eligible_count',0)); end if;
  perform nuet_private.reserve_quota('vocab',array[new_session_id],new_session_id);
  if (nuet_private.current_plan(actor,clock_timestamp())).id is distinct from plan.id
  then raise exception using errcode='NX001',message='PLAN_REQUIRED'; end if;
  started:=clock_timestamp();
  insert into nuet_private.access_leases(account_id,feature,source_type,session_id,plan_version_id,granted_at,expires_at)
    values(actor,'vocab','vocabulary',new_session_id,plan.id,started,started+make_interval(mins=>minutes)) returning id into lease;
  insert into nuet_private.vocabulary_sessions(id,account_id,mode,minutes,lease_id,started_at,deadline_at,flow)
    values(new_session_id,actor,mode,minutes,lease,started,started+make_interval(mins=>minutes),
      case when legacy then 'legacy' when plan.code='premium' and mode<>'cards' then 'phased' else 'recall' end)
    returning * into current_session;
  insert into nuet_private.vocabulary_session_items(session_id,account_id,word_id,word_revision_id,position,due_at_issue)
  select new_session_id,actor,p.word_id,p.version_id,(p.position-1)::integer,p.due
  from unnest(word_ids,item_ids,due_flags) with ordinality as p(word_id,version_id,due,position);
  if current_session.flow='phased' or (legacy and mode<>'cards') then
    -- Select the context from each now-owned pin, then keep the assigned item immutable.
    update nuet_private.vocabulary_session_items i set context_item_id=(
      select c.id from nuet_private.word_context_items c where c.word_version_id=i.word_revision_id
      order by hashtextextended(c.id::text||i.id::text,0),c.id limit 1)
    where i.session_id=new_session_id;
  end if;
  perform nuet_private.save_request(actor,'vocab_start',request_id,payload,jsonb_build_object('id',new_session_id));
  return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_private.issue_vocab(text,integer,uuid,boolean,text[]) owner to nuet_rpc_owner;
revoke all on function nuet_private.issue_vocab(text,integer,uuid,boolean,text[]) from public,anon,authenticated,service_role;

-- Preserve the original entry point and the idempotency payload for existing callers.
create or replace function nuet_private.issue_vocab(mode text,minutes integer,request_id uuid,legacy boolean) returns jsonb
language sql security definer set search_path=''
return nuet_private.issue_vocab(mode,minutes,request_id,legacy,null);

create function nuet_api.start_vocab_practice(minutes integer,practice_states text[],request_id uuid) returns jsonb
language sql security definer set search_path=''
return case when practice_states is null then nuet_private.failure('VALIDATION_ERROR',request_id)
  else nuet_private.issue_vocab('context',minutes,request_id,false,practice_states) end;

create function nuet_api.vocab_practice_counts() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; counts jsonb;
begin
  actor:=nuet_private.active_actor();
  if (nuet_private.current_plan(actor,clock_timestamp())).code <> 'premium'
  then return nuet_private.failure('PLAN_REQUIRED'); end if;
  select coalesce(jsonb_object_agg(category,total),'{}'::jsonb) into counts
  from (
    select nuet_private.vocab_practice_state(s.learning_status,v.seen_count) as category,count(*) as total
    from nuet_private.eligible_vocabulary(actor) v
    cross join lateral nuet_private.vocab_current_status(actor,v.word_id) s
    group by 1
  ) categories;
  return nuet_private.success(counts);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.start_vocab_practice(integer,text[],uuid) owner to nuet_rpc_owner;
alter function nuet_api.vocab_practice_counts() owner to nuet_rpc_owner;
revoke create on schema nuet_private, nuet_api from nuet_rpc_owner;
revoke all on function nuet_private.vocab_practice_state(text,integer),
  nuet_api.start_vocab_practice(integer,text[],uuid),nuet_api.vocab_practice_counts() from public,anon,authenticated,service_role;
grant execute on function nuet_api.start_vocab_practice(integer,text[],uuid),nuet_api.vocab_practice_counts() to authenticated;

commit;
