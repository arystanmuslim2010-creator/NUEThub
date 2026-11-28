begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_private.analytics_rule(actor uuid) returns boolean
language sql set search_path=''
return coalesce((select (f.config->>'advanced')::boolean
  from nuet_private.current_plan(actor,clock_timestamp()) p
  join nuet_private.plan_features f on f.plan_version_id=p.id and f.feature_code='analytics' and f.enabled),false);

create function nuet_private.mock_statistics(actor uuid) returns jsonb
language sql set search_path='' as $$
  with results as (
    select a.id,a.kind,a.format_id,a.retake,a.preview,a.finished_at,r.correct_count,r.total_count,r.answered_count,
      case when a.kind='custom' then 'Custom format' else coalesce(f.title||' v'||f.version,'Archived format') end as format_label
    from nuet_private.mock_attempts a join nuet_private.exam_results r on r.mock_attempt_id=a.id
    left join nuet_private.exam_formats f on f.id=a.format_id
    where a.account_id=actor and a.status='completed'
  ), recent as (
    select * from results order by finished_at desc,id desc limit 10
  ), best as (
    select distinct on (kind,format_id,total_count)
      * from results order by kind,format_id,total_count,correct_count desc,finished_at desc,id desc
  )
  select jsonb_build_object('completed',(select count(*) from results),
    'latest',(select to_jsonb(r) from recent r order by finished_at desc,id desc limit 1),
    'best',coalesce((select jsonb_agg(to_jsonb(b) order by kind,format_id,total_count) from best b),'[]'),
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by finished_at desc,id desc) from recent r),'[]'))
$$;

create function nuet_private.vocabulary_metrics(actor uuid) returns jsonb
language sql set search_path='' as $$
  with review_dates as (
    select distinct (e.event_at at time zone nuet_private.service_timezone())::date as day
    from nuet_private.vocabulary_events e
    where e.account_id=actor and e.event_kind in ('recall','context')
  ), numbered as (
    select day,(row_number() over(order by day desc)-1)::integer as offset
    from review_dates
  ), today as (
    select (clock_timestamp() at time zone nuet_private.service_timezone())::date as day
  )
  select jsonb_build_object('mastered',count(*) filter(where w.recall_known and w.last_context_correct),
    'due',count(*) filter(where w.due_at<=clock_timestamp()),'streak',(
      select count(*) from numbered n cross join today
      where n.day+n.offset=(select max(day) from review_dates)
        and (select max(day) from review_dates)>=today.day-1))
  from nuet_private.eligible_vocabulary(actor) w
$$;

create function nuet_api.get_analytics(period integer default 7,subject_ids uuid[] default null,
  topic_ids uuid[] default null,kind text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; advanced boolean; display_zone text; service_day date; output jsonb;
begin
  actor:=nuet_private.active_actor();
  if period is null or period not in (7,30,90) or (kind is not null and kind not in ('bank','generated','fixed','adaptive'))
    or (subject_ids is not null and (cardinality(subject_ids) not between 1 and 3 or
      exists(select 1 from unnest(subject_ids) as s(id) where id is null)))
    or (topic_ids is not null and (cardinality(topic_ids) not between 1 and 50 or
      exists(select 1 from unnest(topic_ids) as t(id) where id is null)))
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  advanced:=nuet_private.analytics_rule(actor);
  if not advanced and (period<>7 or subject_ids is not null or topic_ids is not null or kind is not null) then
    return nuet_private.failure('PLAN_REQUIRED'); end if;
  display_zone:=nuet_private.service_timezone();
  service_day:=(clock_timestamp() at time zone display_zone)::date;
  with own_events as materialized (
    select a.id,a.question_id,a.semantic_epoch,a.subject_id,a.topic_id,a.source,a.checked_at,a.active_seconds,
      nuet_private.practice_effective_correct(a.id,a.original_correct) as correct,
      row_number() over(partition by a.question_id,a.semantic_epoch order by a.ordinal) as attempt_number
    from nuet_private.question_attempts a where a.account_id=actor
  ), selected as materialized (
    select o.*,(o.checked_at at time zone display_zone)::date as on_date from own_events o
    where o.checked_at >= ((service_day-(period-1))::timestamp at time zone display_zone)
      and (subject_ids is null or o.subject_id=any(subject_ids)) and (topic_ids is null or o.topic_id=any(topic_ids))
      and (kind is null or o.source=kind)
  ), grouped_subjects as (
    select s.id,s.code,s.title,count(a.id) as evidence,count(a.id) filter(where a.correct) as correct
    from nuet_private.subjects s left join selected a on a.subject_id=s.id and a.attempt_number=1
    where s.active and (subject_ids is null or s.id=any(subject_ids)) group by s.id,s.code,s.title,s.ordering
    order by s.ordering
  ), grouped_topics as (
    select a.subject_id,a.topic_id,coalesce(t.title,'Unclassified') as title,count(a.id) as evidence,
      count(a.id) filter(where a.correct) as correct
    from selected a left join nuet_private.topics t on t.id=a.topic_id
    where advanced and a.attempt_number=1 group by a.subject_id,a.topic_id,t.title
    order by count(a.id) filter(where a.correct)*1.0/count(a.id),a.topic_id limit 100
  ), days as (
    select service_day-back as day from generate_series(0,period-1) as f(back)
  ), daily as (
    select days.day,count(a.id) as checked from days left join selected a on a.on_date=days.day group by days.day
  )
  select jsonb_build_object('advanced',advanced,'days',period,'timezone',display_zone,'practice',jsonb_build_object(
    'total',count(*),'unique',count(distinct question_id),'firstCount',count(*) filter(where attempt_number=1),
    'firstCorrect',count(*) filter(where attempt_number=1 and correct),
    'firstAccuracy',round(100.0*count(*) filter(where attempt_number=1 and correct)/nullif(count(*) filter(where attempt_number=1),0)),
    'averageSeconds',round(avg(active_seconds) filter(where attempt_number=1 and active_seconds>0))),
    'subjects',coalesce((select jsonb_agg(to_jsonb(s)) from grouped_subjects s),'[]'),
    'topics',coalesce((select jsonb_agg(to_jsonb(t)) from grouped_topics t),'[]'),
    'daily',coalesce((select jsonb_agg(to_jsonb(d) order by day) from daily d),'[]'),
    'mocks',nuet_private.mock_statistics(actor),'vocab',nuet_private.vocabulary_metrics(actor)) into output from selected;
  return nuet_private.success(output);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.get_dashboard() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; settings nuet_private.user_settings%rowtype; profile nuet_private.profiles%rowtype;
  practice nuet_private.practice_sessions%rowtype; mock nuet_private.mock_attempts%rowtype; vocab nuet_private.vocabulary_sessions%rowtype;
  metrics jsonb; stage_metrics jsonb; recommendation jsonb; path_subject uuid;
  plan nuet_private.plan_versions; fixed_rule nuet_private.plan_features; adaptive_rule nuet_private.plan_features; service_day date;
begin
  actor:=nuet_private.active_actor();
  select * into strict settings from nuet_private.user_settings s where s.account_id=actor;
  select * into strict profile from nuet_private.profiles p where p.account_id=actor;
  practice:=nuet_private.lock_practice(null,actor);
  mock:=nuet_private.lock_mock(null,actor);
  vocab:=nuet_private.lock_vocab_session(null,actor);
  plan:=nuet_private.current_plan(actor,clock_timestamp());
  select * into fixed_rule from nuet_private.plan_features f where f.plan_version_id=plan.id and f.feature_code='fixed_path';
  service_day:=(clock_timestamp() at time zone nuet_private.service_timezone())::date;
  with attempts as (
    select a.id,a.question_id,a.subject_id,row_number() over(partition by a.question_id,a.semantic_epoch order by a.ordinal) as attempt,
      nuet_private.practice_effective_correct(a.id,a.original_correct) as correct
    from nuet_private.question_attempts a where a.account_id=actor
  ), subjects as (
    select s.id,s.code,s.title,s.ordering,count(a.id) as evidence,count(a.id) filter(where a.correct) as correct
    from nuet_private.subjects s left join attempts a on a.subject_id=s.id and a.attempt=1
    where s.active group by s.id,s.code,s.title,s.ordering
  )
  select jsonb_build_object('unique',count(distinct question_id),'total',count(*),
    'firstAccuracy',round(100.0*count(*) filter(where attempt=1 and correct)/nullif(count(*) filter(where attempt=1),0)),
    'subjects',coalesce((select jsonb_agg(to_jsonb(s) order by ordering) from subjects s),'[]'))
  into metrics from attempts;
  with available as (
    select s.id,s.code,s.title,s.ordering,
      count(v.id) as total,count(progress.stage_id) as completed
    from nuet_private.subjects s
    left join nuet_private.paths p on p.subject_id=s.id and p.status='published'
    left join nuet_private.path_version_stages pins on pins.path_version_id=p.live_version_id
    left join nuet_private.stage_versions v on v.id=pins.stage_version_id and fixed_rule.enabled
      and (fixed_rule.eligibility_scope='all_published' or v.access_tier='free')
    left join nuet_private.stage_progress progress on progress.stage_id=pins.stage_id and progress.account_id=actor and v.id is not null
    where s.active group by s.id,s.code,s.title,s.ordering
  )
  select jsonb_build_object('total',coalesce(sum(total),0),'completed',coalesce(sum(completed),0),
    'subjects',coalesce(jsonb_agg(to_jsonb(a) order by ordering),'[]')) into stage_metrics from available a;
  if settings.adaptive_enabled then
    select * into adaptive_rule from nuet_private.plan_features f
      where f.plan_version_id=plan.id and f.feature_code='adaptive_path' and f.enabled;
    if found then
      select s.id into path_subject from nuet_private.subjects s where s.active and exists(
        select 1 from nuet_private.questions q join nuet_private.question_versions v on v.id=q.live_revision_id
        join nuet_private.topics t on t.id=v.topic_id and t.status='active'
        where q.status='published' and q.owner_kind='bank' and v.subject_id=s.id
          and (adaptive_rule.eligibility_scope='all_published' or v.access_tier='free'))
        order by (s.id is distinct from settings.preferred_subject_id),s.ordering limit 1;
      if path_subject is not null then
        recommendation:=jsonb_build_object('mode','adaptive','subjectId',path_subject);
      end if;
    end if;
  else
    select jsonb_build_object('mode','fixed','subjectId',p.subject_id,'stageId',pin.stage_id,'title',v.title)
    into recommendation from nuet_private.paths p join nuet_private.subjects s on s.id=p.subject_id and s.active
    join nuet_private.path_version_stages pin on pin.path_version_id=p.live_version_id
    join nuet_private.stage_versions v on v.id=pin.stage_version_id
    left join nuet_private.stage_progress completed on completed.stage_id=pin.stage_id and completed.account_id=actor
    left join nuet_private.stage_progress prior on prior.stage_id=pin.required_stage_id and prior.account_id=actor
    where p.status='published' and completed.stage_id is null and (pin.required_stage_id is null or prior.stage_id is not null)
      and fixed_rule.enabled and (fixed_rule.eligibility_scope='all_published' or v.access_tier='free')
      and not exists(select 1 from nuet_private.stage_version_items i join nuet_private.questions q on q.id=i.question_id
        where i.stage_version_id=v.id and q.status<>'published')
    order by (p.subject_id is distinct from settings.preferred_subject_id),s.ordering,pin.position limit 1;
  end if;
  return nuet_private.success(jsonb_build_object('examination',jsonb_build_object('date',profile.exam_date,
    'daysLeft',case when profile.exam_date is not null then greatest(0,profile.exam_date-service_day) end,
    'goalCorrect',profile.raw_goal_correct,'goalTotal',profile.raw_goal_total),
    'practice',metrics,'daily',nuet_private.daily_practice_summary(actor),'stages',stage_metrics,'adaptive',settings.adaptive_enabled,
    'mocks',nuet_private.mock_statistics(actor),'vocab',nuet_private.vocabulary_metrics(actor),
    'resume',jsonb_build_object('practice',case when practice.status='open' then practice.id end,
      'practiceMode',case when practice.status='open' then practice.mode end,
      'mock',case when mock.status in ('active','between') then mock.id end,
      'vocab',case when vocab.status='open' then vocab.id end),
    'recommendation',recommendation,'access',nuet_private.access_snapshot(actor)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

grant execute on function nuet_private.analytics_rule(uuid),nuet_private.mock_statistics(uuid),
  nuet_private.vocabulary_metrics(uuid) to nuet_rpc_owner;
alter function nuet_api.get_analytics(integer,uuid[],uuid[],text) owner to nuet_rpc_owner;
alter function nuet_api.get_dashboard() owner to nuet_rpc_owner;
revoke all on function nuet_api.get_analytics(integer,uuid[],uuid[],text),nuet_api.get_dashboard()
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.get_analytics(integer,uuid[],uuid[],text),nuet_api.get_dashboard() to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
