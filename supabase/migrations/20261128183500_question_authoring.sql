begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nuet_content_owner') then
    create role nuet_content_owner nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname = 'nuet_content_owner'
    and (rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'NUET content role has unexpected attributes';
  end if;
end
$$;
grant nuet_content_owner to postgres;
grant usage on schema auth to nuet_content_owner;
grant usage, create on schema nuet_private, nuet_api to nuet_content_owner;
grant execute on function auth.uid() to nuet_content_owner;
alter default privileges for role nuet_content_owner revoke execute on functions from public;

grant execute on function nuet_private.verified_actor(), nuet_private.active_actor(), nuet_private.recent_auth(boolean),
  nuet_private.success(jsonb,uuid), nuet_private.failure(text,uuid,jsonb),
  nuet_private.request_replay(uuid,text,uuid,jsonb), nuet_private.save_request(uuid,text,uuid,jsonb,jsonb),
  nuet_private.valid_safe_blocks(jsonb,boolean), nuet_private.valid_question_options(jsonb),
  nuet_private.question_block_assets(jsonb,jsonb,jsonb) to nuet_content_owner;

create policy content_own_account on nuet_private.accounts for select to nuet_content_owner
  using (id = (select auth.uid()));
create policy content_own_roles on nuet_private.user_roles for select to nuet_content_owner
  using (account_id = (select auth.uid()));
create policy content_own_requests on nuet_private.idempotency_records to nuet_content_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy content_audit_insert on nuet_private.audit_logs for insert to nuet_content_owner
  with check (actor_kind = 'account' and actor_id = (select auth.uid()));

grant select on nuet_private.accounts, nuet_private.user_roles to nuet_content_owner;
grant select, insert on nuet_private.idempotency_records to nuet_content_owner;
grant insert on nuet_private.audit_logs to nuet_content_owner;

create function nuet_private.has_content_role(publish boolean default false) returns boolean
language sql stable set search_path = ''
return exists (
  select 1 from nuet_private.user_roles r join nuet_private.accounts a on a.id = r.account_id
  where r.account_id = (select auth.uid()) and r.revoked_at is null and a.status = 'active'
    and (r.role in ('owner', 'admin') or (r.role = 'editor' and not publish))
);

create function nuet_private.content_actor(write_action boolean default false, publish boolean default false) returns uuid
language plpgsql set search_path = '' as $$
declare
  actor uuid;
begin
  if write_action then
    perform pg_advisory_xact_lock_shared(hashtextextended('nuet:owner-role-changes', 0));
  end if;
  actor := nuet_private.active_actor();
  if not nuet_private.has_content_role(publish) then
    raise exception using errcode = 'NX001', message = 'PERMISSION_DENIED';
  end if;
  if publish and not nuet_private.recent_auth(true) then
    raise exception using errcode = 'NX001', message = 'MFA_REQUIRED';
  end if;
  return actor;
end
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['exam_formats', 'exam_format_sections', 'subjects', 'topics',
    'paths', 'stages', 'mock_papers', 'questions', 'question_versions', 'question_keys', 'assets', 'question_assets']
  loop
    execute format('create policy content_staff on nuet_private.%I to nuet_content_owner
      using ((select nuet_private.has_content_role())) with check ((select nuet_private.has_content_role()))',
      table_name);
    execute format('grant select on nuet_private.%I to nuet_content_owner', table_name);
  end loop;
end
$$;
grant insert on nuet_private.topics, nuet_private.questions, nuet_private.question_versions,
  nuet_private.question_keys, nuet_private.question_assets to nuet_content_owner;
grant update (title, ordering, active, revision, updated_at) on nuet_private.subjects to nuet_content_owner;
grant update (title, parent_id, ordering, status, revision, updated_at) on nuet_private.topics to nuet_content_owner;
grant update (draft_revision_id, change_revision, updated_at) on nuet_private.questions to nuet_content_owner;
-- FOR UPDATE keeps asset/key checks serialized against the snapshot freeze.
grant update (immutable_at) on nuet_private.question_versions to nuet_content_owner;
grant usage on sequence nuet_private.bank_number_counter to nuet_content_owner;

create function nuet_private.content_audit(actor uuid, operation text, kind text, resource uuid,
  request uuid, changes jsonb, reason text default null) returns void
language sql set search_path = '' as $$
  insert into nuet_private.audit_logs (actor_id, actor_kind, action, resource_kind, resource_id,
    request_id, redacted_before_after, reason)
  values (actor, 'account', operation, kind, resource, request, changes, reason)
$$;

create function nuet_private.draft_values(revision_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('subject_id', v.subject_id, 'topic_id', v.topic_id, 'difficulty', v.difficulty,
    'prompt_blocks', v.prompt_blocks, 'option_blocks', v.option_blocks, 'explanation_blocks', v.explanation_blocks,
    'source', v.source, 'license', v.license, 'rights_confirmed', v.rights_confirmed, 'access_tier', v.access_tier,
    'correct_option_id', k.correct_option_id)
  from nuet_private.question_versions v join nuet_private.question_keys k on k.revision_id = v.id
  where v.id = $1
$$;

create function nuet_private.lock_question_scope(scope text, stage uuid, paper uuid, section_code text) returns void
language sql set search_path = ''
return pg_advisory_xact_lock(hashtextextended('nuet:question-import:' ||
  jsonb_build_array(scope, stage, paper, section_code)::text, 0));

create function nuet_private.write_question_draft(
  identity uuid, scope text, stage uuid, paper uuid, section_code text, values_json jsonb,
  expected_revision bigint, request_id uuid, origin uuid default null, origin_family uuid default null
) returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := nuet_private.content_actor(true);
  payload jsonb := jsonb_build_array(identity, scope, stage, paper, section_code,
    values_json, expected_revision, origin, origin_family);
  old nuet_private.questions%rowtype;
  candidate nuet_private.question_versions;
  next_version integer;
  next_epoch integer;
  prior_epoch integer;
  created_revision uuid;
  reply jsonb;
begin
  if jsonb_typeof(values_json) is distinct from 'object' or octet_length(values_json::text) > 130000
    or not (values_json ?& array['subject_id', 'topic_id', 'difficulty', 'prompt_blocks', 'option_blocks',
      'explanation_blocks', 'source', 'license', 'rights_confirmed', 'access_tier', 'correct_option_id'])
    or values_json - array['subject_id', 'topic_id', 'difficulty', 'prompt_blocks', 'option_blocks',
      'explanation_blocks', 'source', 'license', 'rights_confirmed', 'access_tier', 'correct_option_id'] <> '{}'::jsonb
    or jsonb_typeof(values_json->'rights_confirmed') <> 'boolean'
    or jsonb_typeof(values_json->'source') <> 'string' or jsonb_typeof(values_json->'license') <> 'string'
    or jsonb_typeof(values_json->'correct_option_id') <> 'string' then
    raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
  end if;
  reply := nuet_private.request_replay(actor, 'question_draft', request_id, payload);
  if reply is not null then return reply; end if;
  if identity is null then
    if expected_revision is distinct from 0 then
      raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
    end if;
    if exists (select 1 from nuet_private.stages s where s.id = stage and s.status = 'archived')
      or exists (select 1 from nuet_private.mock_papers p where p.id = paper and p.status = 'archived')
    then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
    insert into nuet_private.questions (owner_kind, stage_id, mock_paper_id, mock_section_code, origin_question_id, family_id)
      values (scope, stage, paper, section_code, origin, coalesce(origin_family, gen_random_uuid()))
      returning * into old;
  else
    select * into old from nuet_private.questions where id = identity for update;
    if not found then raise exception using errcode = 'NX001', message = 'NOT_FOUND'; end if;
    if old.change_revision is distinct from expected_revision then
      return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', old.change_revision));
    end if;
    if old.status = 'withdrawn' or (old.status = 'archived' and old.draft_revision_id is null) then
      raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
    end if;
  end if;
  perform nuet_private.lock_question_scope(old.owner_kind, old.stage_id, old.mock_paper_id, old.mock_section_code);
  candidate := jsonb_populate_record(null::nuet_private.question_versions, values_json - 'correct_option_id');
  if not exists (select 1 from nuet_private.subjects s where s.id = candidate.subject_id and s.active)
    or (candidate.topic_id is not null and not exists (
      select 1 from nuet_private.topics t
      where t.id = candidate.topic_id and t.subject_id = candidate.subject_id and t.status = 'active'
    ))
  then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
  select coalesce(max(version_no), 0) + 1 into next_version
    from nuet_private.question_versions where question_id = old.id;
  select semantic_epoch into prior_epoch from nuet_private.question_versions where id = old.live_revision_id;
  -- Default to a new semantic epoch. A reviewed cosmetic publication can explicitly retain the previous epoch.
  next_epoch := coalesce(prior_epoch + 1, 1);
  insert into nuet_private.question_versions (question_id, version_no, semantic_epoch,
    subject_id, topic_id, difficulty, prompt_blocks, option_blocks, explanation_blocks,
    source, license, rights_confirmed, access_tier, created_by)
  values (old.id, next_version, next_epoch, candidate.subject_id, candidate.topic_id,
    candidate.difficulty, candidate.prompt_blocks, candidate.option_blocks, candidate.explanation_blocks,
    btrim(candidate.source), btrim(candidate.license), candidate.rights_confirmed, candidate.access_tier, actor)
  returning id into created_revision;
  insert into nuet_private.question_keys (revision_id, correct_option_id)
    values (created_revision, (values_json->>'correct_option_id')::uuid);
  if exists (select 1 from nuet_private.question_block_assets(candidate.prompt_blocks,
      candidate.option_blocks, candidate.explanation_blocks) ref
    left join nuet_private.assets asset on asset.id = ref.asset_id
    where asset.state is distinct from 'ready') then
    raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
  end if;
  insert into nuet_private.question_assets (revision_id, asset_id, purpose)
    select created_revision, ref.asset_id, ref.purpose from nuet_private.question_block_assets(
      candidate.prompt_blocks, candidate.option_blocks, candidate.explanation_blocks) ref;
  update nuet_private.questions set draft_revision_id = created_revision,
    change_revision = case when identity is null then change_revision else change_revision + 1 end,
    updated_at = clock_timestamp() where id = old.id returning * into old;
  reply := jsonb_build_object('id', old.id, 'revision_id', created_revision, 'revision', old.change_revision,
    'bank_number', old.bank_number, 'version', next_version, 'status', old.status);
  perform nuet_private.content_audit(actor, case when origin is not null then 'question.copy'
    when identity is null then 'question.create' else 'question.save' end, 'question', old.id, request_id,
    jsonb_build_object('revision_id', created_revision, 'revision', old.change_revision, 'owner_kind', old.owner_kind));
  perform nuet_private.save_request(actor, 'question_draft', request_id, payload, reply);
  return reply;
end
$$;

create function nuet_api.admin_create_question(owner_kind text, draft jsonb, request_id uuid,
  stage_id uuid default null, mock_paper_id uuid default null, mock_section_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return nuet_private.success(nuet_private.write_question_draft(null, owner_kind, stage_id,
    mock_paper_id, mock_section_code, draft, 0, request_id), request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation
    or numeric_value_out_of_range then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

create function nuet_api.admin_save_question_draft(question_id uuid, draft jsonb,
  expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  reply jsonb;
begin
  if question_id is null then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  reply := nuet_private.write_question_draft(question_id, null, null, null, null, draft, expected_revision, request_id);
  if reply ? 'error' then return reply; end if;
  return nuet_private.success(reply, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation
    or numeric_value_out_of_range then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

create function nuet_api.admin_copy_question(source_revision_id uuid, owner_kind text,
  subject_id uuid, topic_id uuid, request_id uuid, stage_id uuid default null,
  mock_paper_id uuid default null, mock_section_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(source_revision_id, owner_kind, subject_id, topic_id, stage_id, mock_paper_id, mock_section_code);
  source nuet_private.questions%rowtype;
  draft jsonb;
  reply jsonb;
begin
  actor := nuet_private.content_actor(true);
  reply := nuet_private.request_replay(actor, 'question_copy', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  select q.* into source from nuet_private.question_versions v
  join nuet_private.questions q on q.id = v.question_id
  where v.id = source_revision_id for share of q;
  if not found or source.status = 'withdrawn' then return nuet_private.failure('NOT_FOUND', request_id); end if;
  draft := nuet_private.draft_values(source_revision_id)
    || jsonb_build_object('subject_id', subject_id, 'topic_id', topic_id, 'rights_confirmed', false);
  reply := nuet_private.write_question_draft(null, owner_kind, stage_id, mock_paper_id, mock_section_code, draft,
    0, request_id, source.id, source.family_id);
  perform nuet_private.save_request(actor, 'question_copy', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation
    or numeric_value_out_of_range then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

create function nuet_api.admin_get_draft(question_id uuid, revision_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  identity nuet_private.questions%rowtype;
  selected uuid;
begin
  perform nuet_private.content_actor();
  select * into identity from nuet_private.questions where id = question_id;
  selected := coalesce(revision_id, identity.draft_revision_id, identity.live_revision_id, (
    select v.id from nuet_private.question_versions v where v.question_id = identity.id order by v.version_no desc limit 1
  ));
  if not exists (select 1 from nuet_private.question_versions v where v.id = selected and v.question_id = identity.id) then
    return nuet_private.failure('NOT_FOUND');
  end if;
  return nuet_private.success(jsonb_build_object('question', to_jsonb(identity), 'revision_id', selected,
    'draft', nuet_private.draft_values(selected)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_question_list(scope text, parent_id uuid default null,
  archive_only boolean default false, after_id uuid default null, page_size integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor();
  if scope is null or scope not in ('bank', 'stage', 'mock') or archive_only is null
    or page_size is null or page_size not between 1 and 100
    or (scope = 'bank') <> (parent_id is null)
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with page as (
      select q.id, q.bank_number, q.status, q.change_revision as revision, q.owner_kind, q.mock_section_code,
        q.draft_revision_id, q.live_revision_id, v.subject_id, v.topic_id, v.difficulty, v.access_tier
      from nuet_private.questions q
      join nuet_private.question_versions v on v.id = coalesce(q.draft_revision_id, q.live_revision_id, (
        select history.id from nuet_private.question_versions history where history.question_id = q.id
        order by history.version_no desc limit 1
      ))
      where q.owner_kind = scope and (scope = 'bank' or coalesce(q.stage_id, q.mock_paper_id) = parent_id)
        and archive_only = (q.status in ('archived', 'withdrawn')) and (after_id is null or q.id > after_id)
      order by q.id limit page_size + 1
    ), visible as (select * from page order by id limit page_size)
    select jsonb_build_object('items', coalesce(jsonb_agg(to_jsonb(visible) order by id), '[]'::jsonb),
      'next_cursor', case when (select count(*) from page) > page_size then (array_agg(id order by id desc))[1] end)
    from visible
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_taxonomy_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor();
  return nuet_private.success(jsonb_build_object(
    'subjects', coalesce((select jsonb_agg(to_jsonb(s) order by s.ordering, s.id) from nuet_private.subjects s), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(to_jsonb(t) order by t.subject_id, t.ordering, t.id)
      from nuet_private.topics t), '[]'::jsonb),
    'formats', coalesce((select jsonb_agg(to_jsonb(f) || jsonb_build_object('sections',
      (select jsonb_agg(to_jsonb(s) order by s.position) from nuet_private.exam_format_sections s where s.format_id = f.id))
      order by f.code, f.version) from nuet_private.exam_formats f), '[]'::jsonb)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_save_taxonomy(kind text, changes jsonb, expected_revision bigint, request_id uuid,
  target_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(kind, changes, expected_revision, target_id);
  subject nuet_private.subjects%rowtype;
  topic nuet_private.topics%rowtype;
  reply jsonb;
begin
  actor := nuet_private.content_actor(true);
  if jsonb_typeof(changes) is distinct from 'object' or changes = '{}'::jsonb or octet_length(changes::text) > 1500
    or kind is null or kind not in ('subject', 'topic') then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  reply := nuet_private.request_replay(actor, 'taxonomy_save', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  if kind = 'subject' then
    if target_id is null or changes - array['title', 'ordering'] <> '{}'::jsonb
      then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
    select * into subject from nuet_private.subjects where id = target_id for update;
    if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
    if subject.revision is distinct from expected_revision then
      return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', subject.revision));
    end if;
    subject := jsonb_populate_record(subject, changes);
    update nuet_private.subjects set title = btrim(subject.title), ordering = subject.ordering,
      revision = revision + 1, updated_at = clock_timestamp() where id = target_id returning * into subject;
    reply := to_jsonb(subject);
  elsif target_id is null then
    if expected_revision is distinct from 0 or changes - array['subject_id', 'title', 'ordering', 'code', 'parent_id'] <> '{}'::jsonb
      then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
    topic := jsonb_populate_record(null::nuet_private.topics, changes);
    insert into nuet_private.topics (subject_id, code, title, ordering, parent_id)
      values (topic.subject_id, topic.code, btrim(topic.title), coalesce(topic.ordering, 1), topic.parent_id)
      returning * into topic;
    reply := to_jsonb(topic);
  else
    if changes - array['title', 'ordering', 'parent_id'] <> '{}'::jsonb
      then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
    select * into topic from nuet_private.topics where id = target_id for update;
    if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
    if topic.revision is distinct from expected_revision then
      return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', topic.revision));
    end if;
    topic := jsonb_populate_record(topic, changes);
    update nuet_private.topics set title = btrim(topic.title), ordering = topic.ordering, parent_id = topic.parent_id,
      revision = revision + 1, updated_at = clock_timestamp() where id = target_id returning * into topic;
    reply := to_jsonb(topic);
  end if;
  perform nuet_private.content_audit(actor, 'taxonomy.save', kind, (reply->>'id')::uuid, request_id,
    jsonb_build_object('revision', reply->'revision'));
  perform nuet_private.save_request(actor, 'taxonomy_save', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or foreign_key_violation or unique_violation or invalid_text_representation
    or numeric_value_out_of_range then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

grant execute on function nuet_private.has_content_role(boolean), nuet_private.content_actor(boolean,boolean),
  nuet_private.content_audit(uuid,text,text,uuid,uuid,jsonb,text), nuet_private.draft_values(uuid),
  nuet_private.lock_question_scope(text,uuid,uuid,text),
  nuet_private.write_question_draft(uuid,text,uuid,uuid,text,jsonb,bigint,uuid,uuid,uuid) to nuet_content_owner;

alter function nuet_api.admin_create_question(text,jsonb,uuid,uuid,uuid,text) owner to nuet_content_owner;
alter function nuet_api.admin_save_question_draft(uuid,jsonb,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_copy_question(uuid,text,uuid,uuid,uuid,uuid,uuid,text) owner to nuet_content_owner;
alter function nuet_api.admin_get_draft(uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_question_list(text,uuid,boolean,uuid,integer) owner to nuet_content_owner;
alter function nuet_api.admin_taxonomy_list() owner to nuet_content_owner;
alter function nuet_api.admin_save_taxonomy(text,jsonb,bigint,uuid,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_create_question(text,jsonb,uuid,uuid,uuid,text),
  nuet_api.admin_save_question_draft(uuid,jsonb,bigint,uuid), nuet_api.admin_copy_question(uuid,text,uuid,uuid,uuid,uuid,uuid,text),
  nuet_api.admin_get_draft(uuid,uuid), nuet_api.admin_question_list(text,uuid,boolean,uuid,integer),
  nuet_api.admin_taxonomy_list(), nuet_api.admin_save_taxonomy(text,jsonb,bigint,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_create_question(text,jsonb,uuid,uuid,uuid,text),
  nuet_api.admin_save_question_draft(uuid,jsonb,bigint,uuid), nuet_api.admin_copy_question(uuid,text,uuid,uuid,uuid,uuid,uuid,text),
  nuet_api.admin_get_draft(uuid,uuid), nuet_api.admin_question_list(text,uuid,boolean,uuid,integer),
  nuet_api.admin_taxonomy_list(), nuet_api.admin_save_taxonomy(text,jsonb,bigint,uuid,uuid)
  to authenticated;
revoke create on schema nuet_private, nuet_api from nuet_content_owner;

commit;
