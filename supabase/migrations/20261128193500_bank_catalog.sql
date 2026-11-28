begin;

grant create on schema nuet_api to nuet_rpc_owner;

create table nuet_private.bookmarks (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  question_id uuid not null references nuet_private.questions(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  primary key (account_id, question_id)
);
alter table nuet_private.bookmarks enable row level security;
create policy learner_own_bookmarks on nuet_private.bookmarks to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
grant select, insert, delete on nuet_private.bookmarks to nuet_rpc_owner;

create function nuet_private.bank_search_vector(blocks jsonb) returns tsvector
language sql immutable set search_path = '' as $$
  select to_tsvector('pg_catalog.simple', coalesce(string_agg(element->>'data', ' ' order by position), ''))
  from jsonb_array_elements(blocks) with ordinality as entries(element, position)
  where element->>'type' = 'text'
$$;
create index question_versions_search_idx on nuet_private.question_versions
  using gin (nuet_private.bank_search_vector(prompt_blocks)) where immutable_at is not null;
grant execute on function nuet_private.bank_search_vector(jsonb) to nuet_content_owner;

create function nuet_private.epoch_bank_status(actor uuid, question uuid, epoch integer) returns text
language sql set search_path = '' as $$
  select coalesce((
    select case when nuet_private.practice_effective_correct(first_attempt.id, first_attempt.original_correct) then 'first_correct'
      when exists (select 1 from nuet_private.question_attempts a where a.account_id = actor and a.question_id = question
        and a.semantic_epoch = epoch and nuet_private.practice_effective_correct(a.id, a.original_correct)) then 'corrected'
      else 'incorrect' end
    from nuet_private.question_attempts first_attempt
    where first_attempt.account_id = actor and first_attempt.question_id = question and first_attempt.semantic_epoch = epoch
    order by first_attempt.ordinal limit 1
  ), 'unseen')
$$;

create function nuet_api.bank_taxonomy() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.active_actor();
  return nuet_private.success(jsonb_build_object(
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'title', s.title)
      order by s.ordering, s.id) from nuet_private.subjects s where s.active), '[]'),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'title', t.title,
      'subjectId', t.subject_id, 'parentId', t.parent_id) order by s.ordering, t.ordering, t.id)
      from nuet_private.topics t join nuet_private.subjects s on s.id = t.subject_id and s.active where t.status = 'active'), '[]')
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.bank_catalog(subject_filter uuid, topics_filter uuid[], difficulty_filter text, status_filter text,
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
  if search_text is not null then term := plainto_tsquery('pg_catalog.simple', search_text); end if;

  return nuet_private.success((
    with candidates as (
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
      left join nuet_private.bookmarks b on b.account_id = actor and b.question_id = q.id
      left join nuet_private.quota_disclosures d on d.account_id = actor and d.quota_group = rule.quota_group
        and d.bucket_key = bucket and d.unit_id = q.id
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
      select x.*, nuet_private.epoch_bank_status(actor, x.id, x.semantic_epoch) as progress_status from searchable x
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

create function nuet_api.bank_page(subject_id uuid default null, topic_ids uuid[] default null, difficulty text default null,
  status text default null, bookmarked boolean default false, search text default null, bank_number bigint default null,
  after_bank_number bigint default null, after_id uuid default null, page_size integer default 50) returns jsonb
language sql security definer set search_path = ''
return nuet_private.bank_catalog(subject_id, topic_ids, difficulty, status, bookmarked, search,
  bank_number, after_bank_number, after_id, page_size);

create function nuet_api.bank_facets(subject_id uuid default null, topic_ids uuid[] default null, difficulty text default null,
  status text default null, bookmarked boolean default false, search text default null, bank_number bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  result := nuet_private.bank_catalog(subject_id, topic_ids, difficulty, status, bookmarked, search, bank_number, null, null, 1);
  if result->>'ok' <> 'true' then return result; end if;
  return nuet_private.success((result->'data') - array['items','next_cursor']);
end
$$;

create function nuet_api.set_bookmark(question_id uuid, desired boolean, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(question_id, desired);
  prior jsonb;
  chosen_plan nuet_private.plan_versions;
  reply jsonb;
begin
  actor := nuet_private.active_actor();
  if question_id is null or desired is null then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  prior := nuet_private.request_replay(actor, 'bank_bookmark', request_id, payload);
  perform pg_advisory_xact_lock(hashtextextended('nuet:bookmark:' || actor::text || ':' || question_id::text, 0));
  if prior is null then
    if desired then
      chosen_plan := nuet_private.current_plan(actor, clock_timestamp());
      if not exists (
        select 1 from nuet_private.questions q join nuet_private.question_versions v on v.id = q.live_revision_id
        join nuet_private.plan_features f on f.plan_version_id = chosen_plan.id and f.feature_code = 'bank' and f.enabled
        join nuet_private.subjects s on s.id = v.subject_id and s.active
        join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
        where q.id = set_bookmark.question_id and q.owner_kind = 'bank' and q.status = 'published'
          and (v.access_tier = 'free' or f.eligibility_scope = 'all_published')
      ) then return nuet_private.failure('NOT_FOUND', request_id); end if;
      insert into nuet_private.bookmarks (account_id, question_id) values (actor, question_id) on conflict do nothing;
    else
      delete from nuet_private.bookmarks b where b.question_id = set_bookmark.question_id and b.account_id = actor;
    end if;
    perform nuet_private.save_request(actor, 'bank_bookmark', request_id, payload, '{"updated":true}');
  end if;
  reply := jsonb_build_object('questionId', question_id, 'bookmarked', exists (
    select 1 from nuet_private.bookmarks b where b.question_id = set_bookmark.question_id and b.account_id = actor
  ));
  return nuet_private.success(reply, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

grant execute on function nuet_private.bank_search_vector(jsonb), nuet_private.epoch_bank_status(uuid,uuid,integer),
  nuet_private.bank_catalog(uuid,uuid[],text,text,boolean,text,bigint,bigint,uuid,integer) to nuet_rpc_owner;
alter function nuet_api.bank_taxonomy() owner to nuet_rpc_owner;
alter function nuet_api.bank_page(uuid,uuid[],text,text,boolean,text,bigint,bigint,uuid,integer) owner to nuet_rpc_owner;
alter function nuet_api.bank_facets(uuid,uuid[],text,text,boolean,text,bigint) owner to nuet_rpc_owner;
alter function nuet_api.set_bookmark(uuid,boolean,uuid) owner to nuet_rpc_owner;
revoke all on function nuet_api.bank_taxonomy(), nuet_api.bank_page(uuid,uuid[],text,text,boolean,text,bigint,bigint,uuid,integer),
  nuet_api.bank_facets(uuid,uuid[],text,text,boolean,text,bigint), nuet_api.set_bookmark(uuid,boolean,uuid)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.bank_taxonomy(), nuet_api.bank_page(uuid,uuid[],text,text,boolean,text,bigint,bigint,uuid,integer),
  nuet_api.bank_facets(uuid,uuid[],text,text,boolean,text,bigint), nuet_api.set_bookmark(uuid,boolean,uuid) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
