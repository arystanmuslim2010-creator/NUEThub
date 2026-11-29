begin;

grant create on schema nuet_api to nuet_rpc_owner;

create table nuet_private.stage_progress (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  stage_id uuid not null,
  completed_at timestamptz not null,
  evidence_session_id uuid not null unique,
  stage_version_id uuid not null,
  correct_count integer not null,
  total_count integer not null check (total_count between 1 and 50),
  passed_threshold_bp integer not null check (passed_threshold_bp between 1 and 10000),
  primary key (account_id,stage_id),
  foreign key (stage_id, stage_version_id) references nuet_private.stage_versions(stage_id,id) on delete restrict,
  foreign key (evidence_session_id,account_id) references nuet_private.practice_sessions(id,account_id) on delete restrict,
  check (correct_count between 0 and total_count and correct_count * 10000 >= passed_threshold_bp * total_count)
);
alter table nuet_private.stage_progress enable row level security;
create policy learner_owned_stage_progress on nuet_private.stage_progress to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
grant select,insert on nuet_private.stage_progress to nuet_rpc_owner;

create policy learner_live_paths on nuet_private.paths for select to nuet_rpc_owner using (live_version_id is not null);
create policy learner_live_stages on nuet_private.stages for select to nuet_rpc_owner using (live_version_id is not null);
create policy learner_frozen_paths on nuet_private.path_versions for select to nuet_rpc_owner using (immutable_at is not null);
create policy learner_frozen_stages on nuet_private.stage_versions for select to nuet_rpc_owner using (immutable_at is not null);
create policy learner_published_path_pins on nuet_private.path_version_stages for select to nuet_rpc_owner
  using (exists (select 1 from nuet_private.path_versions v where v.id = path_version_id and v.immutable_at is not null));
create policy learner_published_stage_items on nuet_private.stage_version_items for select to nuet_rpc_owner
  using (exists (select 1 from nuet_private.stage_versions v where v.id = stage_version_id and v.immutable_at is not null));
grant select on nuet_private.paths,nuet_private.stages,nuet_private.path_versions,nuet_private.stage_versions,
  nuet_private.path_version_stages,nuet_private.stage_version_items to nuet_rpc_owner;

create function nuet_private.daily_practice_summary(actor uuid) returns jsonb
language sql set search_path = '' as $$
  with service_day as (
    select nuet_private.service_timezone() as timezone, clock_timestamp() as now_at
  ), bounds as (
    select (now_at at time zone timezone)::date::timestamp at time zone timezone as day_start,
      ((now_at at time zone timezone)::date + 1)::timestamp at time zone timezone as reset_at from service_day
  )
  select jsonb_build_object('goal', p.daily_goal, 'completed', (
    select count(distinct a.question_id) from nuet_private.question_attempts a where a.account_id = actor
      and a.checked_at >= bounds.day_start and a.checked_at < bounds.reset_at
  ), 'resetAt', bounds.reset_at)
  from nuet_private.profiles p cross join bounds where p.account_id = actor
$$;
grant execute on function nuet_private.daily_practice_summary(uuid) to nuet_rpc_owner;

create or replace function nuet_private.practice_fixed_pass(session_row nuet_private.practice_sessions, correct integer, total integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  predecessor uuid;
begin
  select link.required_stage_id into predecessor
    from nuet_private.path_version_stages link join nuet_private.stage_versions version on version.id = link.stage_version_id
    where link.path_version_id = session_row.path_version_id and link.stage_id = session_row.stage_id
      and link.stage_version_id = session_row.stage_version_id and version.threshold_bp = session_row.threshold_bp
      and version.immutable_at is not null;
  if not found or (predecessor is not null and not exists (
    select 1 from nuet_private.stage_progress p where p.account_id = session_row.account_id
      and p.stage_id in (predecessor,session_row.stage_id)
  )) then return null; end if;
  if correct * 10000 < session_row.threshold_bp * total then return false; end if;
  insert into nuet_private.stage_progress(account_id,stage_id,completed_at,evidence_session_id,stage_version_id,
    correct_count,total_count,passed_threshold_bp)
    values (session_row.account_id,session_row.stage_id,clock_timestamp(),session_row.id,
      session_row.stage_version_id,correct,total,session_row.threshold_bp) on conflict do nothing;
  return true;
end
$$;

create function nuet_api.get_path(subject_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  adaptive boolean;
  settings_revision bigint;
  path nuet_private.paths%rowtype;
  plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  stages jsonb;
  recommendation jsonb;
begin
  actor := nuet_private.active_actor();
  if subject_id is null or not exists (select 1 from nuet_private.subjects s where s.id = subject_id and s.active)
  then return nuet_private.failure('NOT_FOUND'); end if;
  select s.adaptive_enabled,s.revision into adaptive,settings_revision
    from nuet_private.user_settings s where s.account_id = actor;
  select * into path from nuet_private.paths p where p.subject_id = get_path.subject_id and p.status = 'published';
  plan := nuet_private.current_plan(actor,clock_timestamp());
  select * into rule from nuet_private.plan_features f where f.plan_version_id = plan.id and f.feature_code = 'fixed_path';
  with status_rows as (
    select link.position,link.stage_id,v.id as stage_version_id,v.title,v.description,v.threshold_bp,
      (select count(*) from nuet_private.stage_version_items i where i.stage_version_id = v.id) as item_count,
      completed.evidence_session_id, completed.completed_at, completed.correct_count, completed.total_count,
      case
        when rule.enabled is distinct from true or (rule.eligibility_scope <> 'all_published' and v.access_tier <> 'free')
          then 'premium_required'
        when s.status <> 'published' or exists (select 1 from nuet_private.stage_version_items i
          join nuet_private.questions q on q.id = i.question_id where i.stage_version_id = v.id and q.status <> 'published')
          then 'unavailable'
        when link.required_stage_id is not null and completed.stage_id is null and predecessor.stage_id is null
          then 'prerequisite_required'
      end as lock_reason
    from nuet_private.path_version_stages link
    join nuet_private.stages s on s.id = link.stage_id
    join nuet_private.stage_versions v on v.id = link.stage_version_id
    left join nuet_private.stage_progress completed on completed.account_id = actor and completed.stage_id = s.id
    left join nuet_private.stage_progress predecessor on predecessor.account_id = actor and predecessor.stage_id = link.required_stage_id
    where link.path_version_id = path.live_version_id
  )
  select coalesce(jsonb_agg(to_jsonb(status_rows) order by position),'[]') into stages from status_rows;
  if adaptive then
    recommendation := jsonb_build_object('mode','adaptive','subject_id',subject_id);
  else
    select jsonb_build_object('mode','fixed','stage_id',entry->'stage_id') into recommendation
    from jsonb_array_elements(stages) entry where entry->>'completed_at' is null and entry->>'lock_reason' is null limit 1;
  end if;
  return nuet_private.success(jsonb_build_object('adaptive',adaptive,'settings_revision',settings_revision,
    'path_id',path.id,'path_version_id',path.live_version_id,'stages',stages,'recommendation',recommendation,
    'daily',nuet_private.daily_practice_summary(actor),'access',nuet_private.access_snapshot(actor)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.adaptive_candidates(actor uuid, chosen_subject uuid, request_seed uuid,
  eligibility text, quota_group text, bucket text, at_time timestamptz)
returns table(question_id uuid, revision_id uuid, rank_score numeric, was_disclosed boolean,
  is_weak boolean, is_wrong boolean, is_unseen boolean, is_review boolean, evidence bigint)
language sql set search_path = '' as $$
  with own as materialized (
    select a.question_id,a.semantic_epoch,a.topic_id,a.source,a.ordinal,a.checked_at,
      nuet_private.practice_effective_correct(a.id,a.original_correct) as correct
    from nuet_private.question_attempts a where a.account_id = actor and a.subject_id = chosen_subject
  ), first_per_epoch as (
    select distinct on (question_id,semantic_epoch) question_id,semantic_epoch,topic_id,source,correct
    from own order by question_id,semantic_epoch,ordinal
  ), topic_metrics as (
    select first.topic_id,count(*) as count_items,count(*) filter (where first.correct) as count_correct
    from first_per_epoch first
    join nuet_private.questions q on q.id = first.question_id
    join nuet_private.question_versions v on v.id = q.live_revision_id and v.semantic_epoch = first.semantic_epoch
    group by first.topic_id
  ), topic_last as (
    select topic_id,max(checked_at) as recent from own group by topic_id
  ), last_attempt as (
    select distinct on (question_id,semantic_epoch) question_id,semantic_epoch,correct,checked_at
    from own where source in ('bank','generated','adaptive')
    order by question_id,semantic_epoch,ordinal desc
  )
  select q.id,v.id,
    0.65*(1-(coalesce(m.count_correct,0)+2.0)/(coalesce(m.count_items,0)+4.0)) +
      0.20*coalesce(least(extract(epoch from at_time-l.recent)/1209600.0,1),1) +
      0.15/(1+coalesce(m.count_items,0)),
    disclosed.unit_id is not null,
    coalesce(m.count_items >= 5 and m.count_correct * 100 < m.count_items * 80,false),
    coalesce(not a.correct and a.checked_at > at_time - interval '14 days',false),
    a.question_id is null,
    coalesce(a.correct and a.checked_at <= at_time - interval '7 days' and m.count_items >= 5 and
      m.count_correct * 100 >= m.count_items * 80,false),
    coalesce(m.count_items,0)
  from nuet_private.questions q
  join nuet_private.question_versions v on v.id = q.live_revision_id and v.subject_id = chosen_subject
  join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
  left join topic_metrics m on m.topic_id = v.topic_id left join topic_last l on l.topic_id = v.topic_id
  left join last_attempt a on a.question_id = q.id and a.semantic_epoch = v.semantic_epoch
  left join nuet_private.quota_disclosures disclosed on disclosed.account_id = actor
    and disclosed.quota_group = $5 and disclosed.bucket_key = bucket and disclosed.unit_id = q.id
  where q.owner_kind = 'bank' and q.status = 'published' and v.immutable_at is not null
    and (v.access_tier = 'free' or eligibility = 'all_published')
  order by
    coalesce(a.correct and a.checked_at > at_time - interval '7 days', false),
    (case when coalesce(m.count_items >= 5 and m.count_correct * 100 >= m.count_items * 80,false)
      then v.difficulty = 'hard' else v.difficulty in ('easy','medium') end) desc,
    3 desc, hashtextextended(q.id::text || request_seed::text,0),q.bank_number
$$;

create function nuet_private.start_hybrid_practice(chosen_mode text, request_id uuid, subject_id uuid, stage_id uuid,
  desired_count integer, smaller_count integer, replace_open uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  seed uuid := gen_random_uuid();
  payload jsonb := jsonb_build_array(chosen_mode,subject_id,stage_id,desired_count,smaller_count,replace_open);
  prior jsonb;
  active nuet_private.practice_sessions%rowtype;
  plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  bank_rule nuet_private.plan_features;
  feature text := case chosen_mode when 'fixed' then 'fixed_path' else 'adaptive_path' end;
  now_at timestamptz;
  picked_stage record;
  ids uuid[] := '{}';
  revisions uuid[] := '{}';
  reasons jsonb := '[]';
  picked record;
  bucket text;
  remaining integer;
  target integer;
  smaller integer;
  slot record;
  used_in_bucket integer;
  labels text[] := array['weak_topic','previously_wrong','new_topic','spaced_review','eligible_review'];
  reset_at timestamptz;
  max_items integer;
begin
  actor := nuet_private.active_actor();
  prior := nuet_private.request_replay(actor,'start_hybrid_practice',request_id,payload);
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || actor::text,0));
  perform nuet_private.active_actor();
  if prior is not null then
    active := nuet_private.lock_practice((prior->>'sessionId')::uuid,actor);
    return nuet_private.success(jsonb_build_object('session',nuet_private.practice_snapshot(active),
      'access',nuet_private.access_snapshot(actor)),request_id);
  end if;
  active := nuet_private.lock_practice(null,actor);
  if active.status = 'open' and active.id is distinct from replace_open then
    return nuet_private.failure('ACTIVE_SESSION',request_id,jsonb_build_object('sessionId',active.id)); end if;
  if active.status is distinct from 'open' and replace_open is not null then
    return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  now_at := clock_timestamp();
  plan := nuet_private.current_plan(actor,now_at);
  select * into rule from nuet_private.plan_features f where f.plan_version_id = plan.id and f.feature_code = feature;
  if not found or not rule.enabled then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
  if chosen_mode = 'fixed' then
    select path.subject_id,s.id,link.path_version_id,link.stage_version_id,v.threshold_bp,v.access_tier,link.required_stage_id
    into picked_stage
    from nuet_private.stages s join nuet_private.paths path on path.id = s.path_id and path.status = 'published'
    join nuet_private.subjects sub on sub.id = path.subject_id and sub.active
    join nuet_private.path_version_stages link on link.path_version_id = path.live_version_id and link.stage_id = s.id
    join nuet_private.stage_versions v on v.id = link.stage_version_id and v.immutable_at is not null
    where s.id = $4 and s.status = 'published';
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    if rule.eligibility_scope <> 'all_published' and picked_stage.access_tier <> 'free' then
      return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
    if picked_stage.required_stage_id is not null and not exists (select 1 from nuet_private.stage_progress p
      where p.account_id = actor and p.stage_id in (picked_stage.required_stage_id,picked_stage.id))
    then return nuet_private.failure('PREREQUISITE_REQUIRED',request_id); end if;
    select array_agg(i.question_id order by i.position),array_agg(i.question_revision_id order by i.position)
    into ids,revisions from nuet_private.stage_version_items i
    join nuet_private.questions q on q.id = i.question_id and q.status = 'published'
    where i.stage_version_id = picked_stage.stage_version_id;
    if ids is null or cardinality(ids) <> (select count(*) from nuet_private.stage_version_items
      where stage_version_id = picked_stage.stage_version_id)
    then return nuet_private.failure('NOT_FOUND',request_id); end if;
  else
    if not exists (select 1 from nuet_private.subjects s where s.id = subject_id and s.active) then
      return nuet_private.failure('NOT_FOUND',request_id); end if;
    max_items := least(50,coalesce((rule.config->>'maxItems')::integer,10));
    target := coalesce(desired_count,max_items);
    if target not between 1 and max_items or (smaller_count is not null and smaller_count not between 1 and target-1)
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    smaller := coalesce(smaller_count,target);
    select * into bank_rule from nuet_private.plan_features f where f.plan_version_id = plan.id and f.feature_code = 'bank';
    if not found or not bank_rule.enabled then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
    if bank_rule.limit_kind <> 'none' then
      bucket := nuet_private.quota_bucket(bank_rule.limit_kind,now_at,nuet_private.service_timezone());
      remaining := greatest(0,bank_rule.max_units - coalesce((select q.count from nuet_private.quota_counters q
        where q.account_id = actor and q.quota_group = bank_rule.quota_group and q.bucket_key = bucket),0));
      if bank_rule.limit_kind = 'daily' then
        reset_at := ((now_at at time zone nuet_private.service_timezone())::date+1)::timestamp at time zone nuet_private.service_timezone();
      end if;
    end if;
    for slot in
      with buckets AS (
        select n,smaller*weight/100 as amount,smaller*weight%100 as remainder
        from (values(1,50),(2,20),(3,20),(4,10)) slots(n,weight)
      ), ranked as (
        select n,amount,row_number() over(order by remainder desc,n) as rank,sum(amount) over() as floored from buckets
      )
      select n,amount+case when rank <= smaller-floored then 1 else 0 end as quota from ranked
      union all select 5,smaller order by n
    loop
      used_in_bucket := 0;
      if slot.quota = 0 then continue; end if;
      for picked in select * from nuet_private.adaptive_candidates(actor,subject_id,seed,rule.eligibility_scope,
        bank_rule.quota_group,bucket,now_at)
      loop
        exit when cardinality(ids) >= smaller or used_in_bucket >= slot.quota;
        if picked.question_id = any(ids) or (not picked.was_disclosed and remaining = 0)
          or not (case slot.n when 1 then picked.is_weak when 2 then picked.is_wrong when 3 then picked.is_unseen
            when 4 then picked.is_review else true end) then continue; end if;
        ids := array_append(ids,picked.question_id);
        revisions := array_append(revisions,picked.revision_id);
        reasons := reasons || jsonb_build_array(jsonb_build_object('question_id',picked.question_id,
          'reason',case when slot.n=3 and picked.evidence>0 then 'untested_question' else labels[slot.n] end,
          'evidence_count',picked.evidence));
        if not picked.was_disclosed and remaining is not null then remaining := remaining-1; end if;
        used_in_bucket := used_in_bucket+1;
      end loop;
    end loop;
    if cardinality(ids) < smaller then return nuet_private.failure('INSUFFICIENT_POOL',request_id,
      jsonb_build_object('eligible_count',cardinality(ids),'resetAt',reset_at)); end if;
    perform nuet_private.reserve_quota('adaptive_path',array[seed],seed);
    perform nuet_private.reserve_quota('bank',ids,seed);
  end if;
  if (nuet_private.current_plan(actor,clock_timestamp())).id is distinct from plan.id then
    raise exception using errcode = 'NX001', message = 'PLAN_REQUIRED'; end if;
  if active.status = 'open' then
    update nuet_private.practice_sessions set status = 'abandoned',finished_at = clock_timestamp(),revision = revision+1
      where id = active.id;
  end if;
  if chosen_mode = 'fixed' then
    active := nuet_private.issue_practice(seed,actor,chosen_mode,feature,plan.id,now_at,ids,revisions,
      jsonb_build_object('algorithm','fixed-v1','required_stage_id',picked_stage.required_stage_id),picked_stage.subject_id,
      picked_stage.id,picked_stage.path_version_id,picked_stage.stage_version_id,picked_stage.threshold_bp);
  else
    active := nuet_private.issue_practice(seed,actor,chosen_mode,feature,plan.id,now_at,ids,revisions,
      jsonb_build_object('algorithm','adaptive-v1','seed',seed,'reasons',reasons),subject_id);
  end if;
  perform nuet_private.save_request(actor,'start_hybrid_practice',request_id,payload,jsonb_build_object('sessionId',seed));
  return nuet_private.success(jsonb_build_object('session',nuet_private.practice_snapshot(active),
    'access',nuet_private.access_snapshot(actor)),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_private.practice_snapshot(nuet_private.practice_sessions) rename to base_practice_snapshot;
create function nuet_private.practice_snapshot(identity nuet_private.practice_sessions) returns jsonb
language sql set search_path=''
return nuet_private.base_practice_snapshot(identity) || jsonb_build_object(
  'stageTitle',(select v.title from nuet_private.stage_versions v where v.id=identity.stage_version_id),
  'adaptiveReasons',case when identity.mode='adaptive' then identity.selection_manifest->'reasons' else '[]'::jsonb end
);
grant execute on function nuet_private.practice_snapshot(nuet_private.practice_sessions) to nuet_rpc_owner;

alter function nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint)
  set schema nuet_private;
revoke all on function nuet_private.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint)
  from public,anon,authenticated,service_role;

create function nuet_api.start_practice(mode text, request_id uuid, subject_id uuid default null, stage_id uuid default null,
  ordered_question_ids uuid[] default null, topic_ids uuid[] default null, difficulty text default null,
  desired_count integer default null, accept_smaller_count integer default null, replace_open_session_id uuid default null,
  bank_status text default null, bookmarked_only boolean default false, search_text text default null,
  exact_bank_number bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if mode in ('bank','generated') then
    return nuet_private.start_practice(mode,request_id,subject_id,stage_id,ordered_question_ids,topic_ids,difficulty,
      desired_count,accept_smaller_count,replace_open_session_id,bank_status,bookmarked_only,search_text,exact_bank_number);
  end if;
  perform nuet_private.active_actor();
  if mode is null or mode not in ('fixed','adaptive') or ordered_question_ids is not null or topic_ids is not null
    or difficulty is not null or bank_status is not null or bookmarked_only is distinct from false
    or search_text is not null or exact_bank_number is not null
    or (mode = 'fixed' and (stage_id is null or subject_id is not null or desired_count is not null or accept_smaller_count is not null))
    or (mode = 'adaptive' and (subject_id is null or stage_id is not null))
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  return nuet_private.start_hybrid_practice(mode,request_id,subject_id,stage_id,desired_count,accept_smaller_count,replace_open_session_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

grant execute on function nuet_private.adaptive_candidates(uuid,uuid,uuid,text,text,text,timestamptz),
  nuet_private.start_hybrid_practice(text,uuid,uuid,uuid,integer,integer,uuid) to nuet_rpc_owner;
alter function nuet_api.get_path(uuid) owner to nuet_rpc_owner;
alter function nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint) owner to nuet_rpc_owner;
revoke all on function nuet_api.get_path(uuid),
  nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.get_path(uuid),
  nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint)
  to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
