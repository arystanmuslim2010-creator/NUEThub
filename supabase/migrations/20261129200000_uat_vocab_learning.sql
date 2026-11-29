begin;


alter table nuet_private.vocabulary_sessions add column flow text not null default 'legacy' check(flow in ('legacy','recall','phased')),
  add column phase text not null default 'recall' check(phase in ('recall','test')),
  add check(flow='phased' or phase='recall');
grant update(phase) on nuet_private.vocabulary_sessions to nuet_rpc_owner;


alter table nuet_private.vocabulary_progress add column learning_status text
  check(learning_status in ('known','learned','needs_review','still_learning'));
grant update(learning_status) on nuet_private.vocabulary_progress to nuet_rpc_owner;


create function nuet_private.vocab_learning_status(recalled boolean, checked boolean) returns text
language sql immutable set search_path=''
return case
  when checked is true and recalled is false then 'learned'
  when checked is false and recalled is true then 'needs_review'
  when recalled is true then 'known'
  when recalled is false or checked is not null then 'still_learning'
end;

create function nuet_private.vocab_current_status(actor uuid, logical_word uuid)
returns table(learning_status text, mastered boolean)
language sql stable set search_path='' as $$
  select coalesce(p.learning_status,nuet_private.vocab_learning_status(p.recall_known,p.last_context_correct)),
    coalesce(p.last_context_correct and p.consecutive_due_successes>=2,false)
  from nuet_private.words w join nuet_private.word_versions v on v.id=w.live_version_id
  left join nuet_private.vocabulary_progress p on p.account_id=actor and p.word_id=w.id and p.semantic_epoch=v.semantic_epoch
  where w.id=logical_word
$$;

create function nuet_private.vocab_results_by_word(session_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('term',v.term,
    'status',nuet_private.vocab_learning_status(r.known,c.correct)) order by i.position),'[]')
  from nuet_private.vocabulary_session_items i join nuet_private.word_versions v on v.id=i.word_revision_id
  join nuet_private.vocabulary_sessions s on s.id=i.session_id
  left join nuet_private.vocabulary_events r on r.session_item_id=i.id and r.event_kind='recall'
  left join nuet_private.vocabulary_events c on c.session_item_id=i.id and c.event_kind='context'
  where i.session_id=$1 and (c.id is not null or (s.flow<>'phased' and r.id is not null))
$$;

create function nuet_private.record_vocab_learning(item nuet_private.vocabulary_session_items,
  recalled boolean, checked boolean, recorded_at timestamptz) returns jsonb
language plpgsql set search_path='' as $$
declare
  prior nuet_private.vocabulary_progress%rowtype;
  epoch integer;
  chain integer;
  next_review timestamptz;
  advanced uuid;
  outcome text:=nuet_private.vocab_learning_status(recalled,checked);
  verified_context boolean;
begin
  select v.semantic_epoch into strict epoch from nuet_private.word_versions v where v.id=item.word_revision_id;
  select p.* into prior from nuet_private.vocabulary_progress p where p.account_id=item.account_id
    and p.word_id=item.word_id and p.semantic_epoch=epoch for update;
  chain:=coalesce(prior.consecutive_due_successes,0);
  next_review:=prior.due_at;
  advanced:=prior.last_advanced_item_id;
  verified_context:=coalesce(checked,prior.last_context_correct);
  if checked is false or (checked is null and not recalled) then
    chain:=0;
    next_review:=recorded_at+interval '15 minutes';
  elsif checked is true and item.due_at_issue and (prior.due_at is null or prior.due_at<=recorded_at) then
    chain:=least(4,chain+1);
    next_review:=recorded_at+make_interval(days=>(array[3,7,14,30])[chain]);
    advanced:=item.id;
  elsif next_review is null or (checked is null and next_review<=recorded_at) then
    next_review:=recorded_at+interval '1 day';
  end if;
  insert into nuet_private.vocabulary_progress(account_id,word_id,semantic_epoch,recall_known,last_context_correct,
    consecutive_due_successes,seen_count,due_at,last_review_at,last_advanced_item_id,learning_status)
  values(item.account_id,item.word_id,epoch,recalled,verified_context,chain,
    coalesce(prior.seen_count,0)+1,next_review,recorded_at,advanced,outcome)
  on conflict(account_id,word_id,semantic_epoch) do update set
    recall_known=excluded.recall_known,last_context_correct=excluded.last_context_correct,
    consecutive_due_successes=excluded.consecutive_due_successes,seen_count=excluded.seen_count,due_at=excluded.due_at,
    last_review_at=excluded.last_review_at,last_advanced_item_id=excluded.last_advanced_item_id,
    learning_status=excluded.learning_status,revision=vocabulary_progress.revision+1;
  return jsonb_build_object('status',outcome,'known',recalled,'lastContextCorrect',verified_context,
    'mastered',verified_context is true and chain>=2,'dueAt',next_review,'consecutiveDueSuccesses',chain);
end
$$;

grant execute on function nuet_private.vocab_learning_status(boolean,boolean),nuet_private.vocab_current_status(uuid,uuid),
  nuet_private.vocab_results_by_word(uuid),nuet_private.record_vocab_learning(nuet_private.vocabulary_session_items,boolean,boolean,timestamptz)
  to nuet_rpc_owner;



create function nuet_private.issue_vocab(mode text,minutes integer,request_id uuid,legacy boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; rules nuet_private.plan_features; plan nuet_private.plan_versions; current_session nuet_private.vocabulary_sessions%rowtype;
  new_session_id uuid:=gen_random_uuid(); lease uuid; started timestamptz; item_ids uuid[]; word_ids uuid[]; due_flags boolean[];
  prior jsonb; payload jsonb:=jsonb_build_array(mode,minutes); max_items integer;
begin
  actor:=nuet_private.active_actor();
  if mode is null or mode not in ('mixed','cards','context','review') or minutes is null or minutes not in (5,10)
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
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
      case when legacy then 'legacy' when plan.code='premium' then 'phased' else 'recall' end) returning * into current_session;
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

grant create on schema nuet_private to nuet_rpc_owner;
alter function nuet_private.issue_vocab(text,integer,uuid,boolean) owner to nuet_rpc_owner;
revoke create on schema nuet_private from nuet_rpc_owner;
revoke all on function nuet_private.issue_vocab(text,integer,uuid,boolean) from public,anon,authenticated,service_role;


create or replace function nuet_api.start_vocab(mode text,minutes integer,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.issue_vocab(mode,minutes,request_id,false);


create or replace function nuet_private.vocab_snapshot(identity nuet_private.vocabulary_sessions) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('id',identity.id,'mode',identity.mode,'minutes',identity.minutes,'status',identity.status,
    'startedAt',identity.started_at,'deadline',identity.deadline_at,'serverNow',clock_timestamp(),
    'flow',identity.flow,'phase',identity.phase,'position',identity.current_position,'revision',identity.revision,'result',nuet_private.vocab_session_result(identity.id),
    'items',case when identity.status<>'open' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('itemId',i.id,'wordId',v.word_id,'wordRevisionId',v.id,
        'term',case when i.position=identity.current_position and ((identity.flow='legacy' and identity.mode<>'context') or (identity.flow<>'legacy' and identity.phase='recall') or graded.id is not null) then v.term end,
        'context',case when c.id is not null and i.position=identity.current_position and (identity.flow='legacy' or identity.phase='test') then jsonb_build_object('id',c.id,'prompt',c.prompt_blocks,'options',
          (select jsonb_agg(jsonb_build_object('id',choice->>'id','content',choice->'blocks')
              order by hashtextextended((choice->>'id')||i.id::text,0)) from jsonb_array_elements(c.options) as options(choice))) end,
        'revealed',case when reveal.id is not null and (identity.flow='legacy' or identity.phase='recall') then jsonb_build_object('definition',v.definition,'translation',v.translation,
          'examples',v.examples) end,'known',recall.known,
        'checked',case when graded.id is not null then jsonb_build_object('correct',graded.correct,
          'selectedOptionId',graded.selected_option_id,'correctOptionId',answer.correct_option_id,'explanation',answer.explanation) end
      ) order by i.position)
      from nuet_private.vocabulary_session_items i join nuet_private.word_versions v on v.id=i.word_revision_id
      left join nuet_private.word_context_items c on c.id=i.context_item_id
      left join nuet_private.vocabulary_events reveal on reveal.session_item_id=i.id and reveal.event_kind='reveal'
      left join nuet_private.vocabulary_events recall on recall.session_item_id=i.id and recall.event_kind='recall'
      left join nuet_private.vocabulary_events graded on graded.session_item_id=i.id and graded.event_kind='context'
      left join nuet_private.word_context_keys answer on graded.id is not null and answer.context_item_id=c.id
      where i.session_id=identity.id and i.account_id=identity.account_id
    ),'[]') end)
$$;

create or replace function nuet_private.vocab_session_result(identity uuid) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('seen',count(distinct e.session_item_id) filter(where e.event_kind in ('recall','context')),
    'recallReviewed',count(*) filter(where e.event_kind='recall'),
    'recallKnown',count(*) filter(where e.event_kind='recall' and e.known),
    'contextAnswered',count(*) filter(where e.event_kind='context'),
    'contextCorrect',count(*) filter(where e.event_kind='context' and e.correct),
    'outcomes',nuet_private.vocab_results_by_word(identity),
    'nextDue',(select min(p.due_at) from nuet_private.vocabulary_session_items pins
      join nuet_private.word_versions v on v.id=pins.word_revision_id
      join nuet_private.vocabulary_progress p on p.account_id=pins.account_id and p.word_id=pins.word_id
        and p.semantic_epoch=v.semantic_epoch where pins.session_id=identity))
  from nuet_private.vocabulary_session_items i left join nuet_private.vocabulary_events e on e.session_item_id=i.id
  where i.session_id=identity
$$;

create or replace function nuet_private.record_vocab_event(session_id uuid,item_id uuid,context_id uuid,
  selected_option uuid,known boolean,event_kind text,request_id uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor uuid; session_row nuet_private.vocabulary_sessions%rowtype;
  item nuet_private.vocabulary_session_items%rowtype; saved nuet_private.vocabulary_events%rowtype;
  context_row nuet_private.word_context_items%rowtype; answer nuet_private.word_context_keys%rowtype;
  payload jsonb:=jsonb_build_array(session_id,item_id,context_id,selected_option,known);
  scope text:='vocab_'||event_kind; reply jsonb; progress jsonb; observed timestamptz; correct boolean; has_next boolean; item_known boolean;
begin
  actor:=nuet_private.active_actor();
  if session_id is null or item_id is null or (event_kind='recall' and known is null)
    or (event_kind='context' and (context_id is null or selected_option is null))
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,scope,request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  session_row:=nuet_private.lock_vocab_session(session_id,actor);
  if session_row.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if session_row.status<>'open' then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
  select * into item from nuet_private.vocabulary_session_items i where i.id=item_id and i.session_id=session_row.id
    and i.account_id=actor and i.position=session_row.current_position;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if (session_row.flow<>'legacy' and ((session_row.phase='recall' and event_kind='context') or
    (session_row.phase='test' and event_kind<>'context')))
  then return nuet_private.failure('PERMISSION_DENIED',request_id); end if;
  if (event_kind='recall' and session_row.flow='legacy' and session_row.mode='context')
    or (event_kind='context' and item.context_item_id is distinct from context_id)
    or (event_kind='reveal' and session_row.flow='legacy' and session_row.mode='context' and not exists(
      select 1 from nuet_private.vocabulary_events e where e.session_item_id=item.id and e.event_kind='context'))
  then return nuet_private.failure('PERMISSION_DENIED',request_id); end if;
  select * into saved from nuet_private.vocabulary_events e where e.session_item_id=item.id and e.event_kind=$6;
  if found then
    if event_kind='reveal' then
      select jsonb_build_object('definition',v.definition,'translation',v.translation,'examples',v.examples)
        into reply from nuet_private.word_versions v where v.id=item.word_revision_id;
      perform nuet_private.save_request(actor,scope,request_id,payload,reply);
      return nuet_private.success(reply,request_id);
    end if;
    return nuet_private.failure('ALREADY_CHECKED',request_id);
  end if;
  if event_kind='recall' and not exists(select 1 from nuet_private.vocabulary_events e
      where e.session_item_id=item.id and e.event_kind='reveal')
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  if event_kind='context' then
    select * into strict context_row from nuet_private.word_context_items c where c.id=item.context_item_id;
    if not context_row.options@>jsonb_build_array(jsonb_build_object('id',selected_option)) then
      return nuet_private.failure('VALIDATION_ERROR',request_id);
    end if;
    select * into strict answer from nuet_private.word_context_keys k where k.context_item_id=context_row.id;
    correct:=answer.correct_option_id=selected_option;
  end if;
  observed:=clock_timestamp();
  if observed>=session_row.deadline_at then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
  insert into nuet_private.vocabulary_events(account_id,session_item_id,event_kind,known,selected_option_id,correct,event_at,request_id)
  values(actor,item.id,event_kind,known,selected_option,correct,observed,request_id);
  if event_kind='reveal' then
    select jsonb_build_object('definition',v.definition,'translation',v.translation,'examples',v.examples)
      into reply from nuet_private.word_versions v where v.id=item.word_revision_id;
  else
    if session_row.flow='legacy' then
      progress:=nuet_private.record_vocab_progress(item,event_kind,known,correct,observed);
    else
      if event_kind='recall' then
        if session_row.flow='recall' then
          progress:=nuet_private.record_vocab_learning(item,known,null,observed);
        end if;
        select exists(select 1 from nuet_private.vocabulary_session_items i where i.session_id=session_row.id
          and i.position=session_row.current_position+1) into has_next;
        update nuet_private.vocabulary_sessions s
        set current_position=case when has_next then s.current_position+1 when s.flow='phased' then 0 else s.current_position end,
          phase=case when not has_next and s.flow='phased' then 'test' else s.phase end,
          status=case when not has_next and s.flow='recall' then 'completed' else s.status end,
          finished_at=case when not has_next and s.flow='recall' then observed else s.finished_at end,
          revision=s.revision+1 where s.id=session_row.id;
      else
        select e.known into strict item_known from nuet_private.vocabulary_events e
        where e.session_item_id=item.id and e.event_kind='recall';
        progress:=nuet_private.record_vocab_learning(item,item_known,correct,observed);
      end if;
    end if;
    reply:=jsonb_build_object('progress',progress,'known',known,'correct',correct,'selectedOptionId',selected_option,
      'correctOptionId',answer.correct_option_id,'explanation',answer.explanation);
  end if;
  perform nuet_private.save_request(actor,scope,request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when unique_violation then return nuet_private.failure('IDEMPOTENCY_CONFLICT',request_id);
end
$$;

create or replace function nuet_private.mutate_vocab_session(session_id uuid,target_position integer,expected_revision bigint,
  request_id uuid,action text) returns jsonb language plpgsql set search_path='' as $$
declare
  actor uuid; current_session nuet_private.vocabulary_sessions%rowtype;
  prior jsonb; scope text:='vocab_'||action;
  payload jsonb:=jsonb_build_array(session_id,target_position,expected_revision);
begin
  actor:=nuet_private.active_actor();
  if session_id is null then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  prior:=nuet_private.request_replay(actor,scope,request_id,payload);
  current_session:=nuet_private.lock_vocab_session(session_id,actor);
  if current_session.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if prior is not null then return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id); end if;
  if action='advance' then
    if current_session.status<>'open' then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
    if current_session.revision is distinct from expected_revision then return nuet_private.failure('REVISION_CONFLICT',request_id,
      jsonb_build_object('revision',current_session.revision,'position',current_session.current_position)); end if;
    if current_session.flow<>'legacy' and (current_session.phase<>'test' or not exists(
      select 1 from nuet_private.vocabulary_session_items i join nuet_private.vocabulary_events e on e.session_item_id=i.id
      where i.session_id=current_session.id and i.position=current_session.current_position and e.event_kind='context'))
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    if target_position is null or target_position<>current_session.current_position+1 or not exists(
      select 1 from nuet_private.vocabulary_session_items i where i.session_id=current_session.id and i.position=target_position)
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    update nuet_private.vocabulary_sessions s set current_position=target_position,revision=s.revision+1
      where id=current_session.id returning * into current_session;
  elsif current_session.status='open' then
    update nuet_private.vocabulary_sessions s set status='completed',finished_at=clock_timestamp(),revision=s.revision+1
      where id=current_session.id returning * into current_session;
  end if;
  perform nuet_private.save_request(actor,scope,request_id,payload,jsonb_build_object('id',current_session.id));
  return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create or replace function nuet_api.vocab_summary() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; session_row nuet_private.vocabulary_sessions; counts jsonb;
begin
  actor:=nuet_private.active_actor();
  session_row:=nuet_private.lock_vocab_session(null,actor);
  select jsonb_build_object('available',count(*),'new',count(*) filter(where v.seen_count is null),
    'due',count(*) filter(where v.due_at<=clock_timestamp()),
    'known',count(*) filter(where v.recall_known),'mastered',count(*) filter(where state.mastered),
    'learned',count(*) filter(where state.learning_status in ('known','learned')))
  into counts from nuet_private.eligible_vocabulary(actor) v
    cross join lateral nuet_private.vocab_current_status(actor,v.word_id) state;
  return nuet_private.success(counts||jsonb_build_object('activeSessionId',
    case when session_row.status='open' then session_row.id end,'access',nuet_private.access_snapshot(actor)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.vocab_page(after_term text default null,after_id uuid default null,page_size integer default 50,
  search text default null,due_only boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if page_size is null or page_size not between 1 and 100 or due_only is null
    or (after_id is null)<>(after_term is null) or length(after_term)>100 or length(search)>100
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with candidates as (
      select v.*,state.learning_status,state.mastered from nuet_private.eligible_vocabulary(actor) v
      cross join lateral nuet_private.vocab_current_status(actor,v.word_id) state
      where (not due_only or v.due_at<=clock_timestamp()) and (search is null or strpos(lower(v.term),lower(btrim(search)))>0)
        and (after_id is null or (lower(v.term),v.word_id)>(lower(after_term),after_id))
      order by lower(v.term),v.word_id limit page_size+1
    ), visible as (select * from candidates order by lower(term),word_id limit page_size)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(v) order by lower(v.term),v.word_id) from visible v),'[]'),
      'next_cursor',case when (select count(*) from candidates)>page_size then (
        select jsonb_build_object('term',term,'id',word_id) from visible order by lower(term) desc,word_id desc limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_private.vocabulary_metrics(actor uuid) returns jsonb
language sql set search_path='' as $$
  with review_dates as (
    select distinct (e.event_at at time zone nuet_private.service_timezone())::date as day
    from nuet_private.vocabulary_events e
    where e.account_id=actor and e.event_kind in ('recall','context')
  ), numbered as (
    select day,(row_number() over(order by day desc)-1)::integer as offset from review_dates
  ), today as (
    select (clock_timestamp() at time zone nuet_private.service_timezone())::date as day
  )
  select jsonb_build_object('mastered',count(*) filter(where state.mastered),
    'learned',count(*) filter(where state.learning_status in ('known','learned')),
    'due',count(*) filter(where w.due_at<=clock_timestamp()),'streak',(
      select count(*) from numbered n cross join today
      where n.day+n.offset=(select max(day) from review_dates)
        and (select max(day) from review_dates)>=today.day-1))
  from nuet_private.eligible_vocabulary(actor) w
  cross join lateral nuet_private.vocab_current_status(actor,w.word_id) state
$$;

commit;
