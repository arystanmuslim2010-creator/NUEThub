begin;

grant create on schema nuet_api to nuet_rpc_owner;

create table nuet_private.vocabulary_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  mode text not null check(mode in ('mixed','cards','context','review')),
  minutes integer not null check(minutes in (5,10)),
  lease_id uuid not null unique references nuet_private.access_leases(id) on delete restrict,
  status text not null default 'open' check(status in ('open','completed','expired','revoked')),
  started_at timestamptz not null,
  deadline_at timestamptz not null,
  finished_at timestamptz,
  current_position integer not null default 0 check(current_position between 0 and 49),
  revision bigint not null default 1 check(revision>=1),
  unique(id,account_id),
  check(deadline_at=started_at+make_interval(mins=>minutes)),
  check((status='open')=(finished_at is null))
);
create unique index vocab_open_account_idx on nuet_private.vocabulary_sessions(account_id) where status='open';

create table nuet_private.vocabulary_session_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  account_id uuid not null,
  word_id uuid not null,
  word_revision_id uuid not null,
  context_item_id uuid,
  position integer not null check(position between 0 and 49),
  due_at_issue boolean not null,
  foreign key(session_id,account_id) references nuet_private.vocabulary_sessions(id,account_id) on delete restrict,
  foreign key(word_id,word_revision_id) references nuet_private.word_versions(word_id,id) on delete restrict,
  foreign key(word_revision_id,context_item_id) references nuet_private.word_context_items(word_version_id,id) on delete restrict,
  unique(session_id,position),
  unique(session_id,word_id),
  unique(id,account_id)
);

create table nuet_private.vocabulary_events (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  session_item_id uuid not null,
  event_kind text not null check(event_kind in ('reveal','recall','context')),
  known boolean,
  selected_option_id uuid,
  correct boolean,
  event_at timestamptz not null,
  request_id uuid not null,
  foreign key(session_item_id,account_id) references nuet_private.vocabulary_session_items(id,account_id) on delete restrict,
  unique(account_id,request_id),
  unique(session_item_id,event_kind),
  check(case event_kind
    when 'reveal' then known is null and selected_option_id is null and correct is null
    when 'recall' then known is not null and selected_option_id is null and correct is null
    when 'context' then known is null and selected_option_id is not null and correct is not null end)
);
create index vocab_events_account_time_idx on nuet_private.vocabulary_events(account_id,event_at desc);

create table nuet_private.vocabulary_progress (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  word_id uuid not null references nuet_private.words(id) on delete restrict,
  semantic_epoch integer not null check(semantic_epoch>=1),
  recall_known boolean,
  last_context_correct boolean,
  consecutive_due_successes integer not null default 0 check(consecutive_due_successes between 0 and 4),
  seen_count integer not null check(seen_count>=1),
  due_at timestamptz not null,
  last_review_at timestamptz not null,
  last_advanced_item_id uuid references nuet_private.vocabulary_session_items(id) on delete restrict,
  revision bigint not null default 1 check(revision>=1),
  primary key(account_id,word_id,semantic_epoch)
);
create index vocab_progress_due_idx on nuet_private.vocabulary_progress(account_id,due_at,word_id);

do $$
declare table_name text;
begin
  foreach table_name in array array['vocabulary_sessions','vocabulary_session_items','vocabulary_events','vocabulary_progress'] loop
    execute format('alter table nuet_private.%I enable row level security',table_name);
    execute format('create policy learner_own_vocab on nuet_private.%I to nuet_rpc_owner
      using (account_id=(select auth.uid())) with check (account_id=(select auth.uid()))',table_name);
    execute format('grant select,insert on nuet_private.%I to nuet_rpc_owner',table_name);
  end loop;
end
$$;
grant update(status,finished_at,current_position,revision) on nuet_private.vocabulary_sessions to nuet_rpc_owner;
grant update(context_item_id) on nuet_private.vocabulary_session_items to nuet_rpc_owner;
grant update(recall_known,last_context_correct,consecutive_due_successes,seen_count,due_at,last_review_at,last_advanced_item_id,revision)
  on nuet_private.vocabulary_progress to nuet_rpc_owner;
create policy learner_published_words on nuet_private.words for select to nuet_rpc_owner using(live_version_id is not null);
create policy learner_published_word_versions on nuet_private.word_versions for select to nuet_rpc_owner using(immutable_at is not null);
create policy learner_pinned_context on nuet_private.word_context_items for select to nuet_rpc_owner using(
  exists(select 1 from nuet_private.vocabulary_session_items i where i.word_revision_id=word_context_items.word_version_id
    and i.account_id=(select auth.uid()))
);
create policy learner_pinned_context_keys on nuet_private.word_context_keys for select to nuet_rpc_owner using(
  exists(select 1 from nuet_private.vocabulary_session_items i where i.context_item_id=word_context_keys.context_item_id
    and i.account_id=(select auth.uid()))
);
grant select(id,status,live_version_id) on nuet_private.words to nuet_rpc_owner;
grant select(id,word_id,semantic_epoch,term,definition,translation,examples,topic_id,level,access_tier,immutable_at)
  on nuet_private.word_versions to nuet_rpc_owner;
grant select on nuet_private.word_context_items,nuet_private.word_context_keys to nuet_rpc_owner;

create function nuet_private.guard_vocab_pin() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or old.context_item_id is not null or new.context_item_id is null
    or to_jsonb(old)-'context_item_id'<>to_jsonb(new)-'context_item_id'
  then raise exception 'Vocabulary session pins are immutable' using errcode='23514'; end if;
  return new;
end
$$;
create trigger vocab_pin_immutable before update or delete on nuet_private.vocabulary_session_items
  for each row execute function nuet_private.guard_vocab_pin();

create function nuet_private.lock_vocab_session(identity uuid,actor uuid) returns nuet_private.vocabulary_sessions
language plpgsql set search_path='' as $$
declare session_row nuet_private.vocabulary_sessions%rowtype; observed timestamptz;
begin
  select * into session_row from nuet_private.vocabulary_sessions s where s.account_id=actor
    and (s.id=identity or (identity is null and s.status='open')) for update;
  if not found then return null; end if;
  observed:=clock_timestamp();
  if session_row.status='open' and (session_row.deadline_at<=observed or
    not nuet_private.active_lease(session_row.lease_id,'vocabulary',session_row.id)) then
    update nuet_private.vocabulary_sessions s set status=case when session_row.deadline_at<=observed then 'expired' else 'revoked' end,
      finished_at=least(observed,session_row.deadline_at),revision=s.revision+1 where id=session_row.id returning * into session_row;
  end if;
  return session_row;
end
$$;

create function nuet_private.vocab_session_result(identity uuid) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('seen',count(distinct e.session_item_id) filter(where e.event_kind in ('recall','context')),
    'recallReviewed',count(*) filter(where e.event_kind='recall'),
    'recallKnown',count(*) filter(where e.event_kind='recall' and e.known),
    'contextAnswered',count(*) filter(where e.event_kind='context'),
    'contextCorrect',count(*) filter(where e.event_kind='context' and e.correct),
    'nextDue',(select min(p.due_at) from nuet_private.vocabulary_session_items pins
      join nuet_private.word_versions v on v.id=pins.word_revision_id
      join nuet_private.vocabulary_progress p on p.account_id=pins.account_id and p.word_id=pins.word_id
        and p.semantic_epoch=v.semantic_epoch where pins.session_id=identity))
  from nuet_private.vocabulary_session_items i left join nuet_private.vocabulary_events e on e.session_item_id=i.id
  where i.session_id=identity
$$;

create function nuet_private.vocab_snapshot(identity nuet_private.vocabulary_sessions) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('id',identity.id,'mode',identity.mode,'minutes',identity.minutes,'status',identity.status,
    'startedAt',identity.started_at,'deadline',identity.deadline_at,'serverNow',clock_timestamp(),
    'position',identity.current_position,'revision',identity.revision,'result',nuet_private.vocab_session_result(identity.id),
    'items',case when identity.status<>'open' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('itemId',i.id,'wordId',v.word_id,'wordRevisionId',v.id,
        'term',case when i.position=identity.current_position and (identity.mode<>'context' or graded.id is not null) then v.term end,
        'context',case when c.id is not null and i.position=identity.current_position then jsonb_build_object('id',c.id,'prompt',c.prompt_blocks,'options',
          (select jsonb_agg(jsonb_build_object('id',choice->>'id','content',choice->'blocks')
              order by hashtextextended((choice->>'id')||i.id::text,0)) from jsonb_array_elements(c.options) as options(choice))) end,
        'revealed',case when reveal.id is not null then jsonb_build_object('definition',v.definition,'translation',v.translation,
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

create function nuet_api.start_vocab(mode text,minutes integer,request_id uuid) returns jsonb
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
  insert into nuet_private.vocabulary_sessions(id,account_id,mode,minutes,lease_id,started_at,deadline_at)
    values(new_session_id,actor,mode,minutes,lease,started,started+make_interval(mins=>minutes)) returning * into current_session;
  insert into nuet_private.vocabulary_session_items(session_id,account_id,word_id,word_revision_id,position,due_at_issue)
  select new_session_id,actor,p.word_id,p.version_id,(p.position-1)::integer,p.due
  from unnest(word_ids,item_ids,due_flags) with ordinality as p(word_id,version_id,due,position);
  if mode<>'cards' then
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

create function nuet_api.resume_vocab(session_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare session_row nuet_private.vocabulary_sessions;
begin
  session_row:=nuet_private.lock_vocab_session(session_id,nuet_private.active_actor());
  if session_row.id is null and session_id is not null then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(case when session_row.id is null then null else nuet_private.vocab_snapshot(session_row) end);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.eligible_vocabulary(actor uuid)
returns table(word_id uuid,term text,level text,topic_id uuid,due_at timestamptz,
  recall_known boolean,last_context_correct boolean,seen_count integer)
language sql set search_path='' as $$
  select w.id,v.term,v.level,v.topic_id,p.due_at,p.recall_known,p.last_context_correct,p.seen_count
  from nuet_private.words w join nuet_private.word_versions v on v.id=w.live_version_id and v.immutable_at is not null
  cross join nuet_private.current_plan(actor,clock_timestamp()) plan
  join nuet_private.plan_features f on f.plan_version_id=plan.id and f.feature_code='vocab' and f.enabled
  left join nuet_private.vocabulary_progress p on p.account_id=actor and p.word_id=w.id and p.semantic_epoch=v.semantic_epoch
  where w.status='published' and (f.eligibility_scope='all_published' or v.access_tier='free')
$$;

create function nuet_api.vocab_summary() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; session_row nuet_private.vocabulary_sessions; counts jsonb;
begin
  actor:=nuet_private.active_actor();
  session_row:=nuet_private.lock_vocab_session(null,actor);
  select jsonb_build_object('available',count(*),'new',count(*) filter(where v.seen_count is null),
    'due',count(*) filter(where v.due_at<=clock_timestamp()),
    'known',count(*) filter(where v.recall_known),'mastered',count(*) filter(where v.recall_known and v.last_context_correct))
  into counts from nuet_private.eligible_vocabulary(actor) v;
  return nuet_private.success(counts||jsonb_build_object('activeSessionId',
    case when session_row.status='open' then session_row.id end,'access',nuet_private.access_snapshot(actor)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.vocab_page(after_term text default null,after_id uuid default null,page_size integer default 50,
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
      select v.* from nuet_private.eligible_vocabulary(actor) v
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

grant execute on function nuet_private.lock_vocab_session(uuid,uuid),nuet_private.vocab_session_result(uuid),
  nuet_private.vocab_snapshot(nuet_private.vocabulary_sessions),nuet_private.eligible_vocabulary(uuid) to nuet_rpc_owner;
alter function nuet_api.start_vocab(text,integer,uuid) owner to nuet_rpc_owner;
alter function nuet_api.resume_vocab(uuid) owner to nuet_rpc_owner;
alter function nuet_api.vocab_summary() owner to nuet_rpc_owner;
alter function nuet_api.vocab_page(text,uuid,integer,text,boolean) owner to nuet_rpc_owner;
revoke all on function nuet_api.start_vocab(text,integer,uuid),nuet_api.resume_vocab(uuid),nuet_api.vocab_summary(),
  nuet_api.vocab_page(text,uuid,integer,text,boolean) from public,anon,authenticated,service_role;
grant execute on function nuet_api.start_vocab(text,integer,uuid),nuet_api.resume_vocab(uuid),nuet_api.vocab_summary(),
  nuet_api.vocab_page(text,uuid,integer,text,boolean) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
