begin;

-- Extend the existing daily payload using the same authorized first-attempt evidence.
create or replace function nuet_api.get_analytics(period integer default 7,subject_ids uuid[] default null,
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
    select days.day,count(a.id) as checked,
      count(a.id) filter(where a.attempt_number=1) as first_count,
      count(a.id) filter(where a.attempt_number=1 and a.correct) as first_correct
    from days left join selected a on a.on_date=days.day group by days.day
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

commit;
