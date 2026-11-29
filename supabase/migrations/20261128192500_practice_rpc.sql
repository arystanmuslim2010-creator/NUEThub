begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_api.start_practice(mode text, request_id uuid, subject_id uuid default null, stage_id uuid default null,
  ordered_question_ids uuid[] default null, topic_ids uuid[] default null, difficulty text default null,
  desired_count integer default null, accept_smaller_count integer default null,
  replace_open_session_id uuid default null, bank_status text default null, bookmarked_only boolean default false,
  search_text text default null, exact_bank_number bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(mode, subject_id, stage_id, ordered_question_ids, topic_ids, difficulty,
    desired_count, accept_smaller_count, replace_open_session_id, bank_status, bookmarked_only, search_text, exact_bank_number);
  replay jsonb;
  current_session nuet_private.practice_sessions%rowtype;
  identity uuid := gen_random_uuid();
  plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  started timestamptz;
  bucket text;
  reset_at timestamptz;
  remaining integer;
  ids uuid[];
  revisions uuid[];
  total_count integer;
  requested integer;
  new_disclosures integer;
  search_term tsquery;
begin
  actor := nuet_private.active_actor();
  if mode is null or mode not in ('bank', 'generated') or stage_id is not null or bookmarked_only is null
    or (mode = 'bank' and (subject_id is not null or topic_ids is not null or difficulty is not null
      or bank_status is not null or search_text is not null or exact_bank_number is not null or bookmarked_only
      or desired_count is not null or accept_smaller_count is not null or ordered_question_ids is null
      or cardinality(ordered_question_ids) not between 1 and 50 or array_ndims(ordered_question_ids) <> 1
      or exists (select 1 from unnest(ordered_question_ids) as input(value) where value is null) or cardinality(ordered_question_ids) <>
        (select count(distinct value) from unnest(ordered_question_ids) as input(value))))
    or (mode = 'generated' and (ordered_question_ids is not null or desired_count is null or desired_count not between 1 and 50
      or (difficulty is not null and difficulty not in ('easy','medium','hard'))
      or (bank_status is not null and bank_status not in ('unseen','first_correct','incorrect','corrected'))
      or (search_text is not null and length(btrim(search_text)) not between 2 and 100)
      or (exact_bank_number is not null and exact_bank_number < 1)
      or (topic_ids is not null and (cardinality(topic_ids) not between 1 and 50 or array_ndims(topic_ids) <> 1
        or exists (select 1 from unnest(topic_ids) as input(value) where value is null)))
      or (accept_smaller_count is not null and (accept_smaller_count < 1 or accept_smaller_count >= desired_count))))
  then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  replay := nuet_private.request_replay(actor, 'practice_start', request_id, payload);
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || actor::text, 0));
  perform nuet_private.active_actor();
  if replay is not null then
    current_session := nuet_private.lock_practice((replay->>'sessionId')::uuid, actor);
    return nuet_private.success(jsonb_build_object('session', nuet_private.practice_snapshot(current_session),
      'access', nuet_private.access_snapshot(actor)), request_id);
  end if;
  current_session := nuet_private.lock_practice(null, actor);
  if current_session.status = 'open' and current_session.id is distinct from replace_open_session_id then
    return nuet_private.failure('ACTIVE_SESSION', request_id, jsonb_build_object('sessionId', current_session.id));
  end if;
  if (current_session.status is distinct from 'open' and replace_open_session_id is not null)
  then return nuet_private.failure('REVISION_CONFLICT', request_id); end if;
  started := clock_timestamp();
  plan := nuet_private.current_plan(actor, started);
  select * into rule from nuet_private.plan_features f where f.plan_version_id = plan.id and f.feature_code = 'bank';
  if not found or not rule.enabled then return nuet_private.failure('PLAN_REQUIRED', request_id); end if;
  if rule.limit_kind <> 'none' then
    bucket := nuet_private.quota_bucket(rule.limit_kind, started, nuet_private.service_timezone());
    remaining := rule.max_units - coalesce((
      select q.count from nuet_private.quota_counters q
      where q.account_id = actor and q.quota_group = rule.quota_group and q.bucket_key = bucket), 0);
    if rule.limit_kind = 'daily' then
      reset_at := ((started at time zone nuet_private.service_timezone())::date + 1)::timestamp at time zone nuet_private.service_timezone();
    end if;
  end if;
  if mode = 'bank' then
    select array_agg(q.id order by input.position), array_agg(v.id order by input.position),
      count(*) filter (where previous.unit_id is null) into ids, revisions, new_disclosures
    from unnest(ordered_question_ids) with ordinality as input(id, position)
    join nuet_private.questions q on q.id = input.id and q.owner_kind = 'bank' and q.status = 'published'
    join nuet_private.question_versions v on v.id = q.live_revision_id and v.immutable_at is not null
    left join nuet_private.quota_disclosures previous on previous.account_id = actor and previous.quota_group = rule.quota_group
      and previous.bucket_key = bucket and previous.unit_id = q.id
    join nuet_private.subjects s on s.id = v.subject_id and s.active
    join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
    where v.access_tier = 'free' or rule.eligibility_scope = 'all_published';
    if coalesce(cardinality(ids), 0) <> cardinality(ordered_question_ids) then
      return nuet_private.failure('NOT_FOUND', request_id);
    end if;
    if remaining is not null and new_disclosures > remaining then
      return nuet_private.failure('QUOTA_EXCEEDED', request_id,
        jsonb_build_object('remaining', greatest(remaining, 0), 'resetAt', reset_at));
    end if;
  else
    requested := coalesce(accept_smaller_count, desired_count);
    if search_text is not null then search_term := plainto_tsquery('pg_catalog.simple', search_text); end if;
    with ordered_pool as (
      select q.id, v.id as revision_id, q.bank_number,
        hashtextextended(q.id::text || identity::text, 0) as order_key,
        previous.unit_id is not null as previously_disclosed
      from nuet_private.questions q
      join nuet_private.question_versions v on v.id = q.live_revision_id and v.immutable_at is not null
      join nuet_private.subjects s on s.id = v.subject_id and s.active
      join nuet_private.topics t on t.id = v.topic_id and t.status = 'active'
      left join nuet_private.quota_disclosures previous on previous.account_id = actor and previous.quota_group = rule.quota_group
        and previous.bucket_key = bucket and previous.unit_id = q.id
      where q.owner_kind = 'bank' and q.status = 'published'
        and (v.access_tier = 'free' or rule.eligibility_scope = 'all_published')
        and (start_practice.subject_id is null or v.subject_id = start_practice.subject_id)
        and (topic_ids is null or v.topic_id = any(topic_ids))
        and (start_practice.difficulty is null or v.difficulty = start_practice.difficulty)
        and (exact_bank_number is null or q.bank_number = exact_bank_number)
        and (bank_status is null or nuet_private.epoch_bank_status(actor, q.id, v.semantic_epoch) = bank_status)
        and (not bookmarked_only or exists (
          select 1 from nuet_private.bookmarks b where b.account_id = actor and b.question_id = q.id))
        and (search_term is null or nuet_private.bank_search_vector(v.prompt_blocks) @@ search_term)
    ), costed_pool as (
      select *, count(*) filter (where not previously_disclosed)
        over (order by order_key, bank_number rows unbounded preceding) as new_count from ordered_pool
    ), chosen as (
      select * from costed_pool where remaining is null or previously_disclosed or new_count <= remaining
      order by order_key, bank_number limit requested
    )
    select array_agg(id order by order_key, bank_number), array_agg(revision_id order by order_key, bank_number), count(*)
      into ids, revisions, total_count from chosen;
    if total_count < requested then
      return nuet_private.failure('INSUFFICIENT_POOL', request_id,
        jsonb_build_object('eligible_count', total_count, 'resetAt', reset_at));
    end if;
  end if;
  perform nuet_private.reserve_quota('bank', ids, identity);
  if (nuet_private.current_plan(actor, clock_timestamp())).id is distinct from plan.id then
    raise exception using errcode = 'NX001', message = 'PLAN_REQUIRED';
  end if;
  if current_session.status = 'open' then
    update nuet_private.practice_sessions set status = 'abandoned', finished_at = clock_timestamp(), revision = revision + 1
      where id = current_session.id;
  end if;
  current_session := nuet_private.issue_practice(identity, actor, mode, 'bank', plan.id, started, ids, revisions,
    jsonb_build_object('algorithm', case when mode = 'bank' then 'explicit-v1' else 'generated-v1' end,
      'subjectId', subject_id, 'topicIds', topic_ids, 'difficulty', difficulty, 'bankStatus', bank_status,
      'bookmarked', bookmarked_only, 'search', search_text, 'bankNumber', exact_bank_number, 'seed', identity), subject_id);
  perform nuet_private.save_request(actor, 'practice_start', request_id, payload, jsonb_build_object('sessionId', identity));
  return nuet_private.success(jsonb_build_object('session', nuet_private.practice_snapshot(current_session),
    'access', nuet_private.access_snapshot(actor)), request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.resume_practice(session_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare session_row nuet_private.practice_sessions%rowtype;
begin
  session_row := nuet_private.lock_practice(session_id, nuet_private.active_actor());
  if session_row.id is null and session_id is not null then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(case when session_row.id is null then null else nuet_private.practice_snapshot(session_row) end);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.mutate_practice_item(session_id uuid, item_id uuid, selected_option_id uuid,
  expected_revision bigint, request_id uuid, required_question_revision uuid, grade boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  scope text := case when grade then 'practice_grade' else 'practice_draft' end;
  payload jsonb := jsonb_build_array(session_id, item_id, selected_option_id, expected_revision, required_question_revision);
  replay jsonb;
  session_row nuet_private.practice_sessions%rowtype;
  session_item nuet_private.practice_session_items%rowtype;
  grade_at timestamptz;
  key uuid;
  reply jsonb;
begin
  actor := nuet_private.active_actor();
  if session_id is null or item_id is null or expected_revision is null or expected_revision < 1
    or (grade and (required_question_revision is null or selected_option_id is null)) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  replay := nuet_private.request_replay(actor, scope, request_id, payload);
  if replay is not null then
    return nuet_private.success(replay || case when grade
      then jsonb_build_object('checked', nuet_private.practice_checked(item_id)) else '{}'::jsonb end, request_id);
  end if;
  session_row := nuet_private.lock_practice(session_id, actor);
  if session_row.id is null then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if session_row.status <> 'open' then return nuet_private.failure('SESSION_CLOSED', request_id); end if;
  select * into session_item from nuet_private.practice_session_items i
    where i.id = item_id and i.session_id = session_row.id and i.account_id = actor for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if not nuet_private.active_lease(session_row.lease_id, 'practice', session_row.id) then
    return nuet_private.failure('SESSION_CLOSED', request_id);
  end if;
  if exists (select 1 from nuet_private.questions q where q.id = session_item.question_id and q.status = 'withdrawn') then
    return nuet_private.failure('NOT_FOUND', request_id);
  end if;
  if exists (select 1 from nuet_private.question_attempts a where a.session_item_id = session_item.id) then
    return nuet_private.failure('ALREADY_CHECKED', request_id, jsonb_build_object('revision', session_item.item_revision));
  end if;
  if session_item.item_revision <> expected_revision
    or (grade and session_item.question_revision_id <> required_question_revision) then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object(
      'revision', session_item.item_revision, 'draftOptionId', session_item.draft_option_id));
  end if;
  if selected_option_id is not null and not (selected_option_id = any(session_item.option_order)) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  if grade then
    perform pg_advisory_xact_lock_shared(hashtextextended('nuet:assessment:' || session_item.question_revision_id::text, 0));
    if not nuet_private.active_lease(session_row.lease_id, 'practice', session_row.id) then
      return nuet_private.failure('SESSION_CLOSED', request_id);
    end if;
    key := nuet_private.assessment_key(session_item.question_revision_id);
    if key is null then return nuet_private.failure('TEMPORARY_UNAVAILABLE', request_id); end if;
  end if;
  grade_at := clock_timestamp();
  if grade then
    insert into nuet_private.question_attempts (account_id, session_id, session_item_id, question_id, question_revision_id,
      semantic_epoch, subject_id, topic_id, selected_option_id, original_correct, checked_at, source, active_seconds, request_id)
    select actor, session_row.id, session_item.id, session_item.question_id, v.id, v.semantic_epoch, v.subject_id,
      v.topic_id, selected_option_id, selected_option_id = key, grade_at, session_row.mode,
      greatest(0, least(600, floor(extract(epoch from grade_at - greatest(session_row.started_at, session_item.updated_at)))::integer)), request_id
    from nuet_private.question_versions v where v.id = session_item.question_revision_id;
  end if;
  update nuet_private.practice_session_items set draft_option_id = selected_option_id, item_revision = item_revision + 1, updated_at = grade_at
    where id = session_item.id returning * into session_item;
  reply := jsonb_build_object('itemId', session_item.id, 'itemRevision', session_item.item_revision,
    'draftOptionId', session_item.draft_option_id);
  perform nuet_private.save_request(actor, scope, request_id, payload, reply);
  return nuet_private.success(reply || case when grade
    then jsonb_build_object('checked', nuet_private.practice_checked(session_item.id)) else '{}'::jsonb end, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.save_practice_draft(session_id uuid, item_id uuid, selected_option_id uuid,
  expected_revision bigint, request_id uuid) returns jsonb
language sql security definer set search_path = ''
return nuet_private.mutate_practice_item(session_id, item_id, selected_option_id, expected_revision, request_id, null, false);

create function nuet_api.check_practice_answer(session_id uuid, item_id uuid, question_revision_id uuid, selected_option_id uuid,
  expected_item_revision bigint, request_id uuid) returns jsonb
language sql security definer set search_path = ''
return nuet_private.mutate_practice_item(session_id, item_id, selected_option_id,
  expected_item_revision, request_id, question_revision_id, true);

create function nuet_private.practice_fixed_pass(session_row nuet_private.practice_sessions, correct integer, total integer)
returns boolean language sql set search_path = ''
return null::boolean;

create function nuet_private.mutate_practice_session(session_id uuid, expected_revision bigint, request_id uuid,
  action text, next_position integer default null, accept_unanswered boolean default false) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  scope text := 'practice_' || action;
  payload jsonb := jsonb_build_array(session_id, expected_revision, next_position, accept_unanswered);
  replay jsonb;
  session_row nuet_private.practice_sessions%rowtype;
  total integer;
  answered integer;
  correct integer;
  passed boolean;
  previous_position integer;
  finish_time timestamptz;
begin
  actor := nuet_private.active_actor();
  if session_id is null or expected_revision is null or expected_revision < 1 or accept_unanswered is null then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  replay := nuet_private.request_replay(actor, scope, request_id, payload);
  session_row := nuet_private.lock_practice(session_id, actor);
  if session_row.id is null then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if replay is not null then return nuet_private.success(nuet_private.practice_snapshot(session_row), request_id); end if;
  if session_row.status <> 'open' then return nuet_private.failure('SESSION_CLOSED', request_id); end if;
  if session_row.revision <> expected_revision then return nuet_private.failure('REVISION_CONFLICT',
    request_id, jsonb_build_object('revision', session_row.revision, 'position', session_row.current_position)); end if;
  if action = 'position' then
    if next_position is null or not exists (select 1 from nuet_private.practice_session_items i
      where i.session_id = session_row.id and i.position = next_position)
    then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
    previous_position := session_row.current_position;
    update nuet_private.practice_sessions set current_position = next_position, revision = revision + 1
      where id = session_row.id returning * into session_row;
    if previous_position <> next_position then
      update nuet_private.practice_session_items i set updated_at = clock_timestamp()
        where i.session_id = session_row.id and i.position = next_position;
    end if;
  elsif action = 'abandon' then
    update nuet_private.practice_sessions set status = 'abandoned', finished_at = clock_timestamp(), revision = revision + 1
      where id = session_row.id returning * into session_row;
  elsif action = 'finish' then
    perform pg_advisory_xact_lock_shared(hashtextextended('nuet:assessment:' || pins.question_revision_id::text, 0))
      from (select i.question_revision_id from nuet_private.practice_session_items i
        where i.session_id = session_row.id order by i.question_revision_id) pins;
    if not nuet_private.active_lease(session_row.lease_id, 'practice', session_row.id) then
      return nuet_private.failure('SESSION_CLOSED', request_id);
    end if;
    select count(*), count(a.id), count(*) filter (where nuet_private.practice_effective_correct(a.id, a.original_correct))
      into total, answered, correct from nuet_private.practice_session_items i
    left join nuet_private.question_attempts a on a.session_item_id = i.id where i.session_id = session_row.id;
    if answered < total and (not accept_unanswered or session_row.mode = 'fixed') then
      return nuet_private.failure('CONFIRM_UNANSWERED', request_id, jsonb_build_object('total', total, 'answered', answered));
    end if;
    if session_row.mode = 'fixed' then
      passed := nuet_private.practice_fixed_pass(session_row, correct, total);
      if passed is null then return nuet_private.failure('PERMISSION_DENIED', request_id); end if;
    end if;
    finish_time := clock_timestamp();
    insert into nuet_private.practice_results(session_id, account_id, correct, total, answered, stage_passed, finished_at)
      values (session_row.id, actor, correct, total, answered, passed, finish_time);
    update nuet_private.practice_sessions set status = 'completed', finished_at = finish_time, revision = revision + 1
      where id = session_row.id returning * into session_row;
  else return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  perform nuet_private.save_request(actor, scope, request_id, payload, jsonb_build_object('sessionId', session_row.id));
  return nuet_private.success(nuet_private.practice_snapshot(session_row), request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.set_practice_position(session_id uuid, "position" integer, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.mutate_practice_session(session_id, expected_revision, request_id, 'position', "position");

create function nuet_api.finish_practice(session_id uuid, accept_unanswered boolean, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.mutate_practice_session(session_id, expected_revision, request_id, 'finish', null, accept_unanswered);

create function nuet_api.abandon_practice(session_id uuid, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.mutate_practice_session(session_id, expected_revision, request_id, 'abandon');

create function nuet_api.practice_history(mode text default null, before_time timestamptz default null,
  before_id uuid default null, page_size integer default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid;
begin
  actor := nuet_private.active_actor();
  if page_size is null or page_size not between 1 and 100 or (before_time is null) <> (before_id is null)
    or (mode is not null and mode not in ('bank','generated','fixed','adaptive'))
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with candidates as (
      select s.id, s.mode, s.status, s.finished_at, r.correct, r.answered, r.total, r.stage_passed, r.score_revision
      from nuet_private.practice_sessions s left join nuet_private.practice_results r on r.session_id = s.id
      where s.account_id = actor and s.status <> 'open' and (practice_history.mode is null or s.mode = practice_history.mode)
        and (before_id is null or (s.finished_at, s.id) < (before_time, before_id))
      order by s.finished_at desc, s.id desc limit page_size + 1
    ), shown as (select * from candidates order by finished_at desc, id desc limit page_size)
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(shown) order by finished_at desc, id desc) from shown), '[]'),
      'next_cursor', case when (select count(*) from candidates) > page_size then (
        select jsonb_build_object('id', id, 'finished_at', finished_at) from shown order by finished_at, id limit 1
      ) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

grant execute on function nuet_private.mutate_practice_item(uuid,uuid,uuid,bigint,uuid,uuid,boolean),
  nuet_private.practice_fixed_pass(nuet_private.practice_sessions,integer,integer),
  nuet_private.mutate_practice_session(uuid,bigint,uuid,text,integer,boolean)
  to nuet_rpc_owner;
alter function nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint) owner to nuet_rpc_owner;
alter function nuet_api.resume_practice(uuid) owner to nuet_rpc_owner;
alter function nuet_api.save_practice_draft(uuid,uuid,uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.check_practice_answer(uuid,uuid,uuid,uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.set_practice_position(uuid,integer,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.finish_practice(uuid,boolean,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.abandon_practice(uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.practice_history(text,timestamptz,uuid,integer) owner to nuet_rpc_owner;
revoke all on function nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint),
  nuet_api.resume_practice(uuid), nuet_api.save_practice_draft(uuid,uuid,uuid,bigint,uuid),
  nuet_api.check_practice_answer(uuid,uuid,uuid,uuid,bigint,uuid),
  nuet_api.set_practice_position(uuid,integer,bigint,uuid), nuet_api.finish_practice(uuid,boolean,bigint,uuid),
  nuet_api.abandon_practice(uuid,bigint,uuid), nuet_api.practice_history(text,timestamptz,uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.start_practice(text,uuid,uuid,uuid,uuid[],uuid[],text,integer,integer,uuid,text,boolean,text,bigint),
  nuet_api.resume_practice(uuid), nuet_api.save_practice_draft(uuid,uuid,uuid,bigint,uuid),
  nuet_api.check_practice_answer(uuid,uuid,uuid,uuid,bigint,uuid),
  nuet_api.set_practice_position(uuid,integer,bigint,uuid), nuet_api.finish_practice(uuid,boolean,bigint,uuid),
  nuet_api.abandon_practice(uuid,bigint,uuid), nuet_api.practice_history(text,timestamptz,uuid,integer)
  to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
