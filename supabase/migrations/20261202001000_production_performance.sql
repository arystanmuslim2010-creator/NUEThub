begin;

create table nuet_private.bank_catalog_counts (
  subject_id uuid not null,
  topic_id uuid not null,
  difficulty text not null,
  amount bigint not null check (amount >= 0),
  primary key (subject_id, topic_id, difficulty)
);
alter table nuet_private.bank_catalog_counts enable row level security;
create policy bank_catalog_counts_rpc on nuet_private.bank_catalog_counts for select to nuet_rpc_owner using (true);
grant select on nuet_private.bank_catalog_counts to nuet_rpc_owner;

-- Live revisions are immutable. The lock makes the initial totals and the change triggers atomic.
lock table nuet_private.questions in share row exclusive mode;
insert into nuet_private.bank_catalog_counts
select v.subject_id, v.topic_id, v.difficulty, count(*)
from nuet_private.questions q join nuet_private.question_versions v on v.id = q.live_revision_id
where q.owner_kind = 'bank' and q.status = 'published'
group by v.subject_id, v.topic_id, v.difficulty;

create function nuet_private.update_bank_catalog_counts() returns trigger
language plpgsql security definer set search_path = '' as $$
declare changes text; delta record;
begin
  -- Transition names are constants bound by the statement triggers below.
  changes := case tg_op
    when 'INSERT' then 'select live_revision_id, owner_kind, status, 1 as amount from bank_new'
    when 'DELETE' then 'select live_revision_id, owner_kind, status, -1 as amount from bank_old'
    else 'select live_revision_id, owner_kind, status, 1 as amount from bank_new
      union all select live_revision_id, owner_kind, status, -1 from bank_old' end;
  for delta in execute 'select v.subject_id, v.topic_id, v.difficulty, sum(c.amount) as amount
    from (' || changes || ') c join nuet_private.question_versions v on v.id = c.live_revision_id
    where c.owner_kind = ''bank'' and c.status = ''published''
    group by v.subject_id, v.topic_id, v.difficulty having sum(c.amount) <> 0
    order by v.subject_id, v.topic_id, v.difficulty'
  loop
    if delta.amount < 0 then
      update nuet_private.bank_catalog_counts
      set amount = amount + delta.amount
      where subject_id = delta.subject_id and topic_id = delta.topic_id and difficulty = delta.difficulty;
      if not found then raise exception 'Bank catalogue count invariant'; end if;
    else
      insert into nuet_private.bank_catalog_counts values (delta.subject_id, delta.topic_id, delta.difficulty, delta.amount)
      on conflict (subject_id, topic_id, difficulty)
      do update set amount = nuet_private.bank_catalog_counts.amount + excluded.amount;
    end if;
  end loop;
  return null;
end
$$;
revoke all on function nuet_private.update_bank_catalog_counts() from public, anon, authenticated, service_role;

create trigger bank_catalog_counts_insert after insert on nuet_private.questions
  referencing new table as bank_new for each statement execute function nuet_private.update_bank_catalog_counts();
create trigger bank_catalog_counts_update after update on nuet_private.questions
  referencing old table as bank_old new table as bank_new
  for each statement execute function nuet_private.update_bank_catalog_counts();
create trigger bank_catalog_counts_delete after delete on nuet_private.questions
  referencing old table as bank_old for each statement execute function nuet_private.update_bank_catalog_counts();

create function nuet_private.bank_attempt_states(actor uuid)
returns table (question_id uuid, semantic_epoch integer, progress_status text)
language sql stable set search_path = '' as $$
  with attempts as (
    select a.question_id, a.semantic_epoch,
      row_number() over (partition by a.question_id, a.semantic_epoch order by a.ordinal) as ordinal_rank,
      coalesce(adjustment.effective_correct, a.original_correct) as correct
    from nuet_private.question_attempts a
    left join lateral (
      -- Apply the latest correction exactly as practice_effective_correct does.
      select g.effective_correct from nuet_private.grade_adjustments g
      join nuet_private.question_corrections c on c.id = g.correction_id
      where g.practice_event_id = a.id order by c.correction_no desc limit 1
    ) adjustment on true
    where a.account_id = actor
  )
  select a.question_id, a.semantic_epoch,
    case when bool_or(a.correct) filter (where a.ordinal_rank = 1) then 'first_correct'
         when bool_or(a.correct) then 'corrected' else 'incorrect' end
  from attempts a group by a.question_id, a.semantic_epoch
$$;
revoke all on function nuet_private.bank_attempt_states(uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_private.bank_attempt_states(uuid) to nuet_rpc_owner;

create function nuet_private.bank_catalog_browse(actor uuid, subject_filter uuid, topics_filter uuid[],
  difficulty_filter text, after_number bigint, after_id uuid, page_size integer,
  rule nuet_private.plan_features, remaining integer, bucket text)
returns jsonb language sql set search_path = '' as $$
  with totals as materialized (
    select s.code as subject, c.subject_id, c.topic_id, c.difficulty, c.amount
    from nuet_private.bank_catalog_counts c
    join nuet_private.subjects s on s.id = c.subject_id and s.active
    join nuet_private.topics t on t.id = c.topic_id and t.status = 'active'
    where c.amount > 0 and (subject_filter is null or c.subject_id = subject_filter)
      and (topics_filter is null or c.topic_id = any(topics_filter))
      and (difficulty_filter is null or c.difficulty = difficulty_filter)
  ), total as (
    select coalesce(sum(amount), 0)::bigint as count from totals
  ), actor_states as materialized (
    select * from nuet_private.bank_attempt_states(actor)
  ), fetched as materialized (
    select q.id, q.bank_number, s.code as subject, s.id as subject_id, v.topic_id, v.difficulty, v.semantic_epoch, v.access_tier
    from nuet_private.questions q
    join nuet_private.question_versions v on v.id = q.live_revision_id and v.immutable_at is not null
    join nuet_private.subjects s on s.id = v.subject_id and s.active
    join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
    where q.owner_kind = 'bank' and q.status = 'published'
      and (subject_filter is null or v.subject_id = subject_filter)
      and (topics_filter is null or v.topic_id = any(topics_filter))
      and (difficulty_filter is null or v.difficulty = difficulty_filter)
      and (after_number is null or (q.bank_number, q.id) > (after_number, after_id))
    order by q.bank_number, q.id limit page_size + 1
  ), visible as (
    select f.*, coalesce(a.progress_status, 'unseen') as progress_status,
      exists (select 1 from nuet_private.bookmarks b where b.account_id = actor and b.question_id = f.id) as bookmarked,
      case when rule.enabled is distinct from true or (rule.eligibility_scope <> 'all_published' and f.access_tier <> 'free')
        then 'premium_required'
        when remaining <= 0 and not exists (
          select 1 from nuet_private.quota_disclosures d where d.account_id = actor and d.quota_group = rule.quota_group
            and d.bucket_key = bucket and d.unit_id = f.id
        ) then 'quota_exhausted' end as lock_reason
    from (select * from fetched order by bank_number, id limit page_size) f
    left join actor_states a on a.question_id = f.id and a.semantic_epoch = f.semantic_epoch
  ), own_epochs as materialized (
    select a.progress_status
    from actor_states a
    join nuet_private.questions q on q.id = a.question_id and q.owner_kind = 'bank' and q.status = 'published'
    join nuet_private.question_versions v on v.id = q.live_revision_id and v.immutable_at is not null
      and a.semantic_epoch = v.semantic_epoch
    where exists (
      select 1 from totals d where d.subject_id = v.subject_id and d.topic_id = v.topic_id
        and d.difficulty = v.difficulty
    )
  ), progress_counts as (
    select e.progress_status as status, count(*) as count from own_epochs e group by e.progress_status
    union all
    select 'unseen', total.count - (select count(*) from own_epochs) from total
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'bankNumber', bank_number, 'subject', subject, 'subjectId', subject_id, 'topicId', topic_id,
      'difficulty', difficulty, 'status', progress_status, 'bookmarked', bookmarked,
      'accessible', lock_reason is null, 'lockReason', lock_reason) order by bank_number, id) from visible), '[]'),
    'total', (select count from total),
    'facets', jsonb_build_object(
      'subjects', coalesce((select jsonb_object_agg(subject, amount) from
        (select subject, sum(amount) as amount from totals group by subject) grouped), '{}'),
      'topics', coalesce((select jsonb_object_agg(topic_id, amount) from
        (select topic_id, sum(amount) as amount from totals group by topic_id) grouped), '{}'),
      'difficulty', coalesce((select jsonb_object_agg(difficulty, amount) from
        (select difficulty, sum(amount) as amount from totals group by difficulty) grouped), '{}'),
      'statuses', coalesce((select jsonb_object_agg(status, count) from progress_counts where count > 0), '{}')
    ),
    'next_cursor', case when (select count(*) from fetched) > page_size then (
      select jsonb_build_object('bankNumber', bank_number, 'id', id) from visible order by bank_number desc, id desc limit 1
    ) end,
    'access', nuet_private.access_snapshot(actor)
  )
$$;
revoke all on function nuet_private.bank_catalog_browse(uuid,uuid,uuid[],text,bigint,uuid,integer,nuet_private.plan_features,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function nuet_private.bank_catalog_browse(uuid,uuid,uuid[],text,bigint,uuid,integer,nuet_private.plan_features,integer,text)
  to nuet_rpc_owner;

-- Cover the exact public metadata join without reading prompt or answer bodies.
create index bank_catalog_revision_cover on nuet_private.question_versions (id)
  include (subject_id, topic_id, difficulty, semantic_epoch, access_tier) where immutable_at is not null;
create index bank_catalog_live_cover on nuet_private.questions (bank_number, id)
  include (live_revision_id) where owner_kind = 'bank' and status = 'published' and live_revision_id is not null;

create or replace function nuet_private.bank_catalog(subject_filter uuid, topics_filter uuid[], difficulty_filter text, status_filter text,
  bookmarks_only boolean, search_text text, exact_number bigint, after_number bigint, after_id uuid, page_size integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid;
  now_at timestamptz;
  plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  term tsquery;
  bucket text;
  remaining integer;
begin
  actor := nuet_private.active_actor();
  if page_size is null or page_size not between 1 and 100 or bookmarks_only is null
    or (topics_filter is not null and (array_ndims(topics_filter) is distinct from 1
      or cardinality(topics_filter) not between 1 and 50 or exists (select 1 from unnest(topics_filter) as t(id) where id is null)))
    or (difficulty_filter is not null and difficulty_filter not in ('easy', 'medium', 'hard'))
    or (status_filter is not null and status_filter not in ('unseen','first_correct','incorrect','corrected'))
    or (search_text is not null and length(btrim(search_text)) not between 2 and 100)
    or (exact_number is not null and exact_number < 1)
    or (after_number is null) <> (after_id is null) or (after_number is not null and after_number < 1)
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  now_at := clock_timestamp();
  plan := nuet_private.current_plan(actor, now_at);
  select * into rule from nuet_private.plan_features f where f.plan_version_id = plan.id and f.feature_code = 'bank';
  if rule.limit_kind <> 'none' then
    bucket := nuet_private.quota_bucket(rule.limit_kind, now_at, nuet_private.service_timezone());
    remaining := rule.max_units - coalesce((
      select q.count from nuet_private.quota_counters q where q.account_id = actor
        and q.quota_group = rule.quota_group and q.bucket_key = bucket
    ), 0);
  end if;
  if search_text is null and exact_number is null and status_filter is null and not bookmarks_only then
    return nuet_private.success(nuet_private.bank_catalog_browse(actor, subject_filter, topics_filter,
      difficulty_filter, after_number, after_id, page_size, rule, remaining, bucket));
  end if;
  if search_text is not null then term := plainto_tsquery('pg_catalog.simple', search_text); end if;

  return nuet_private.success((
    with actor_bookmarks as materialized (
      select question_id from nuet_private.bookmarks where account_id = actor
    ), actor_disclosures as materialized (
      select unit_id from nuet_private.quota_disclosures
      where account_id = actor and quota_group = rule.quota_group and bucket_key = bucket
        and remaining <= 0
    ), candidates as (
      select q.id, q.bank_number, s.code as subject, s.id as subject_id, v.topic_id,
        v.difficulty, v.semantic_epoch, b.question_id is not null as bookmarked,
        case when rule.enabled is distinct from true or (rule.eligibility_scope <> 'all_published' and v.access_tier <> 'free')
          then 'premium_required'
          when remaining is not null and remaining <= 0 and d.unit_id is null then 'quota_exhausted' end as lock_reason,
        v.id as live_id
      from nuet_private.questions q
      join nuet_private.question_versions v on v.id = q.live_revision_id and v.immutable_at is not null
      join nuet_private.subjects s on s.id = v.subject_id and s.active
      join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
      left join actor_bookmarks b on b.question_id = q.id
      left join actor_disclosures d on d.unit_id = q.id
      where q.owner_kind = 'bank' and q.status = 'published'
        and (subject_filter is null or v.subject_id = subject_filter)
        and (topics_filter is null or v.topic_id = any(topics_filter))
        and (difficulty_filter is null or v.difficulty = difficulty_filter)
        and (exact_number is null or q.bank_number = exact_number)
        and (not bookmarks_only or b.question_id is not null)
    ), searchable as (
      select c.* from candidates c
      where term is null or (c.lock_reason is null and c.live_id in (
        select v.id from nuet_private.question_versions v where v.immutable_at is not null
          and nuet_private.bank_search_vector(v.prompt_blocks) @@ term
      ))
    ), states as (
      select x.*, coalesce(attempt_status.progress_status, 'unseen') as progress_status
      from searchable x
      left join nuet_private.bank_attempt_states(actor) attempt_status
        on attempt_status.question_id = x.id and attempt_status.semantic_epoch = x.semantic_epoch
    ), filtered as materialized (
      select * from states where status_filter is null or progress_status = status_filter
    ), fetched as materialized (
      select * from filtered f where after_number is null or (f.bank_number, f.id) > (after_number, after_id)
      order by f.bank_number, f.id limit page_size + 1
    ), visible as (
      select * from fetched order by bank_number, id limit page_size
    )
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'bankNumber', bank_number, 'subject', subject, 'subjectId', subject_id, 'topicId', topic_id,
        'difficulty', difficulty, 'status', progress_status, 'bookmarked', bookmarked,
        'accessible', lock_reason is null, 'lockReason', lock_reason) order by bank_number, id) from visible), '[]'),
      'total', (select count(*) from filtered),
      'facets', jsonb_build_object(
        'subjects', coalesce((select jsonb_object_agg(subject, amount) from (
          select subject, count(*) amount from filtered group by subject) levels), '{}'),
        'topics', coalesce((select jsonb_object_agg(topic_id, amount) from (
          select topic_id, count(*) amount from filtered group by topic_id) levels), '{}'),
        'statuses', coalesce((select jsonb_object_agg(progress_status, amount) from (
          select progress_status, count(*) amount from filtered group by progress_status) levels), '{}'),
        'difficulty', coalesce((select jsonb_object_agg(difficulty, amount) from (
          select difficulty, count(*) amount from filtered group by difficulty) levels), '{}')
      ),
      'next_cursor', case when (select count(*) from fetched) > page_size then (
        select jsonb_build_object('bankNumber', bank_number, 'id', id) from visible order by bank_number desc, id desc limit 1
      ) end,
      'access', nuet_private.access_snapshot(actor)
    )
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.update_profile(patch jsonb, expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  saved nuet_private.profiles;
  candidate nuet_private.profiles;
  payload jsonb := jsonb_build_object('patch', patch, 'expected_revision', expected_revision);
  snapshot jsonb;
begin
  actor := nuet_private.active_actor();
  if patch is null or jsonb_typeof(patch) <> 'object' or patch = '{}'::jsonb
    or expected_revision is null or expected_revision < 1 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  if exists (
    select 1 from jsonb_each(patch) as entry(key, value)
    where not case
      when entry.key in ('display_name', 'locale', 'timezone') then jsonb_typeof(entry.value) = 'string'
      when entry.key in ('raw_goal_correct', 'raw_goal_total') then jsonb_typeof(entry.value) in ('number', 'null')
      when entry.key = 'daily_goal' then jsonb_typeof(entry.value) = 'number'
      when entry.key = 'exam_date' then jsonb_typeof(entry.value) in ('string', 'null')
      when entry.key = 'dark_theme' then jsonb_typeof(entry.value) = 'boolean'
      else false
    end
  ) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  snapshot := nuet_private.request_replay(actor, 'update_profile', request_id, payload);
  if snapshot is not null then
    -- The user may have changed other fields since the original write.
    return nuet_private.success(nuet_private.account_snapshot(actor), request_id);
  end if;
  select * into strict saved from nuet_private.profiles where account_id = actor for update;
  if saved.revision <> expected_revision then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', saved.revision));
  end if;
  candidate := jsonb_populate_record(saved, patch);
  candidate.display_name := btrim(candidate.display_name);
  -- Stored time zones were already validated. Consult the name registry only on a change.
  if candidate.locale !~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
    or (candidate.timezone is distinct from saved.timezone and not exists (
      select 1 from pg_timezone_names z where z.name = candidate.timezone
    )) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  update nuet_private.profiles set
    display_name = candidate.display_name, exam_date = candidate.exam_date, daily_goal = candidate.daily_goal,
    raw_goal_correct = candidate.raw_goal_correct, raw_goal_total = candidate.raw_goal_total,
    locale = candidate.locale, timezone = candidate.timezone, dark_theme = candidate.dark_theme,
    updated_at = clock_timestamp(), revision = saved.revision + 1
  where account_id = actor;
  snapshot := nuet_private.account_snapshot(actor);
  perform nuet_private.save_request(actor, 'update_profile', request_id, payload, '{"updated":true}');
  return nuet_private.success(snapshot, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range
    or invalid_datetime_format or datetime_field_overflow then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

commit;
