begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.question_import_batches (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references nuet_private.accounts(id) on delete restrict,
  owner_kind text not null check (owner_kind in ('bank','stage','mock')),
  stage_id uuid references nuet_private.stages(id) on delete restrict,
  mock_paper_id uuid references nuet_private.mock_papers(id) on delete restrict,
  mock_section_code text check (mock_section_code in ('math','ctps')),
  staging_request_id uuid not null,
  rows_json jsonb not null check (jsonb_typeof(rows_json) = 'array' and jsonb_array_length(rows_json) between 1 and 500),
  manifest_hash bytea not null check (octet_length(manifest_hash) = 32),
  report jsonb not null,
  created_at timestamptz not null default statement_timestamp(),
  committed_at timestamptz,
  commit_receipt jsonb,
  unique (actor_id, staging_request_id),
  check ((committed_at is null) = (commit_receipt is null)),
  check (case owner_kind
    when 'bank' then stage_id is null and mock_paper_id is null and mock_section_code is null
    when 'stage' then stage_id is not null and mock_paper_id is null and mock_section_code is null
    when 'mock' then stage_id is null and mock_paper_id is not null and mock_section_code is not null
  end)
);
create index question_import_rate_idx on nuet_private.question_import_batches (actor_id, created_at);
alter table nuet_private.question_import_batches enable row level security;
create policy content_own_imports on nuet_private.question_import_batches to nuet_content_owner
  using (actor_id = (select auth.uid()) and (select nuet_private.has_content_role()))
  with check (actor_id = (select auth.uid()) and (select nuet_private.has_content_role()));
grant select, insert on nuet_private.question_import_batches to nuet_content_owner;
grant update (committed_at, commit_receipt) on nuet_private.question_import_batches to nuet_content_owner;

create function nuet_private.import_normalized_blocks(blocks jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(
    case element->>'type'
      when 'text' then jsonb_build_array('text', regexp_replace(btrim(element->>'data'), '[[:space:]]+', ' ', 'g'))
      when 'image' then jsonb_build_array('image', element->'data'->'assetId')
      else element
    end order by position
  ), '[]'::jsonb)
  from jsonb_array_elements(blocks) with ordinality as entries(element, position)
$$;

create function nuet_private.question_import_fingerprint(prompt jsonb, options jsonb) returns bytea
language sql immutable set search_path = '' as $$
  select sha256(convert_to(jsonb_build_array(nuet_private.import_normalized_blocks(prompt),
    (select jsonb_agg(choice order by choice) from (
      select nuet_private.import_normalized_blocks(value->'blocks') as choice from jsonb_array_elements(options)
    ) option_content))::text, 'UTF8'))
$$;

create index question_versions_import_fingerprint_idx on nuet_private.question_versions
  (nuet_private.question_import_fingerprint(prompt_blocks, option_blocks));

create function nuet_private.validate_import_question(draft jsonb, scope text, owner_subject uuid, section_code text)
returns text[] language plpgsql set search_path = '' as $$
declare
  candidate nuet_private.question_versions;
  findings text[] := '{}';
  prompt_ok boolean;
  options_ok boolean;
  explanation_ok boolean;
begin
  if jsonb_typeof(draft) is distinct from 'object' or octet_length(draft::text) > 130000
    or not (draft ?& array['subject_id', 'topic_id', 'difficulty', 'prompt_blocks', 'option_blocks', 'explanation_blocks',
      'source', 'license', 'rights_confirmed', 'access_tier', 'correct_option_id'])
    or draft - array['subject_id', 'topic_id', 'difficulty', 'prompt_blocks', 'option_blocks', 'explanation_blocks',
      'source', 'license', 'rights_confirmed', 'access_tier', 'correct_option_id'] <> '{}'::jsonb
    or jsonb_typeof(draft->'subject_id') <> 'string' or jsonb_typeof(draft->'topic_id') not in ('null', 'string')
    or jsonb_typeof(draft->'source') <> 'string' or jsonb_typeof(draft->'license') <> 'string'
    or jsonb_typeof(draft->'rights_confirmed') <> 'boolean'
  then return array['INVALID_FIELDS']; end if;
  candidate := jsonb_populate_record(null::nuet_private.question_versions, draft - 'correct_option_id');
  if not exists (select 1 from nuet_private.subjects s where s.id = candidate.subject_id and s.active
      and (scope <> 'mock' or s.exam_section_code = section_code))
    or (scope = 'stage' and candidate.subject_id is distinct from owner_subject)
  then findings := array_append(findings, 'INVALID_SUBJECT'); end if;
  if scope = 'bank' and candidate.topic_id is null or (candidate.topic_id is not null and not exists (
    select 1 from nuet_private.topics t where t.id = candidate.topic_id and t.subject_id = candidate.subject_id and t.status = 'active'
  )) then findings := array_append(findings, 'INVALID_TOPIC'); end if;
  if candidate.difficulty is null or candidate.difficulty not in ('easy','medium','hard')
    or candidate.access_tier is null or candidate.access_tier not in ('free','premium') then
    findings := array_append(findings, 'INVALID_CLASSIFICATION');
  end if;
  if not candidate.rights_confirmed or length(btrim(candidate.source)) not between 1 and 500
    or length(btrim(candidate.license)) not between 1 and 200 then findings := array_append(findings, 'RIGHTS_REQUIRED'); end if;
  prompt_ok := nuet_private.valid_safe_blocks(candidate.prompt_blocks);
  options_ok := nuet_private.valid_question_options(candidate.option_blocks);
  explanation_ok := nuet_private.valid_safe_blocks(candidate.explanation_blocks);
  if not prompt_ok then findings := array_append(findings, 'INVALID_PROMPT'); end if;
  if not options_ok then findings := array_append(findings, 'INVALID_OPTIONS'); end if;
  if not explanation_ok then findings := array_append(findings, 'INVALID_EXPLANATION'); end if;
  if jsonb_typeof(draft->'correct_option_id') <> 'string' or not coalesce(
    candidate.option_blocks @> jsonb_build_array(jsonb_build_object('id', draft->'correct_option_id')), false)
  then findings := array_append(findings, 'INVALID_KEY'); end if;
  if prompt_ok and options_ok and explanation_ok and exists (
    select 1 from nuet_private.question_block_assets(candidate.prompt_blocks, candidate.option_blocks, candidate.explanation_blocks) ref
    left join nuet_private.assets a on a.id = ref.asset_id where a.state is distinct from 'ready'
  ) then findings := array_append(findings, 'ASSET_NOT_READY'); end if;
  return findings;
exception when invalid_text_representation or numeric_value_out_of_range then return array['INVALID_FIELDS'];
end
$$;

create function nuet_private.inspect_question_import(scope text, stage uuid, paper uuid, section_code text, rows_json jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  stage_subject uuid;
  entry record;
  findings text[];
  warnings text[];
  report jsonb := '[]'::jsonb;
  refs text[] := '{}';
  fingerprints bytea[] := '{}';
  fingerprint bytea;
  ref text;
  matches_same_scope boolean;
  matches_other_scope boolean;
  valid boolean := true;
begin
  if scope = 'stage' then
    select p.subject_id into stage_subject from nuet_private.stages s
      join nuet_private.paths p on p.id = s.path_id where s.id = stage and s.status <> 'archived' and p.status <> 'archived';
    if not found then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
  elsif scope = 'mock' and not exists (select 1 from nuet_private.mock_papers p where p.id = paper
    and p.status <> 'archived' and (p.kind = 'full' or (p.kind = 'math' and section_code = 'math')
      or (p.kind = 'thinking' and section_code = 'ctps')))
  then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
  for entry in select value, ordinality as row_index from jsonb_array_elements(rows_json) with ordinality loop
    findings := '{}';
    warnings := '{}';
    ref := null;
    if jsonb_typeof(entry.value) <> 'object' or entry.value - array['question_ref','draft'] <> '{}'::jsonb
      or jsonb_typeof(entry.value->'question_ref') is distinct from 'string' then
      findings := array['INVALID_ROW'];
    else
      ref := btrim(entry.value->>'question_ref');
      if ref !~ '^[A-Za-z0-9_./-]{1,100}$' then
        findings := array['INVALID_REFERENCE'];
        ref := null;
      elsif ref = any(refs) then
        findings := array['DUPLICATE_REFERENCE'];
      else
        refs := array_append(refs, ref);
      end if;
      findings := findings || nuet_private.validate_import_question(entry.value->'draft', scope, stage_subject, section_code);
      if cardinality(findings) = 0 then
        fingerprint := nuet_private.question_import_fingerprint(entry.value->'draft'->'prompt_blocks',
          entry.value->'draft'->'option_blocks');
        if fingerprint = any(fingerprints) then
          findings := array_append(findings, 'DUPLICATE_BATCH');
        else
          fingerprints := array_append(fingerprints, fingerprint);
        end if;
        select coalesce(bool_or(in_target), false), coalesce(bool_or(not in_target), false)
        into matches_same_scope, matches_other_scope
        from (
          select (q.owner_kind = scope and q.stage_id is not distinct from stage
            and q.mock_paper_id is not distinct from paper and q.mock_section_code is not distinct from section_code) as in_target
          from nuet_private.question_versions v join nuet_private.questions q on q.id = v.question_id
          where nuet_private.question_import_fingerprint(v.prompt_blocks, v.option_blocks) = fingerprint
        ) existing;
        if matches_same_scope then findings := array_append(findings, 'DUPLICATE_TARGET'); end if;
        if matches_other_scope then warnings := array_append(warnings, 'POSSIBLE_CROSS_OWNER_DUPLICATE'); end if;
      end if;
    end if;
    valid := valid and cardinality(findings) = 0;
    report := report || jsonb_build_array(jsonb_build_object('row', entry.row_index, 'question_ref', ref,
      'errors', to_jsonb(findings), 'warnings', to_jsonb(warnings)));
  end loop;
  return jsonb_build_object('valid', valid, 'rows', report);
end
$$;

create function nuet_api.admin_import_stage(owner_kind text, rows_json jsonb, request_id uuid,
  stage_id uuid default null, mock_paper_id uuid default null, mock_section_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(owner_kind, stage_id, mock_paper_id, mock_section_code, rows_json);
  batch nuet_private.question_import_batches%rowtype;
  report jsonb;
  reply jsonb;
begin
  actor := nuet_private.content_actor(true);
  if jsonb_typeof(rows_json) is distinct from 'array' or octet_length(rows_json::text) > 10485760
    or owner_kind is null or owner_kind not in ('bank','stage','mock')
    or (stage_id is not null) <> (owner_kind = 'stage')
    or (mock_paper_id is not null) <> (owner_kind = 'mock')
    or (mock_section_code is not null) <> (owner_kind = 'mock')
    or (mock_section_code is not null and mock_section_code not in ('math','ctps')) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  if jsonb_array_length(rows_json) not between 1 and 500 then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  reply := nuet_private.request_replay(actor, 'question_import_stage', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:question-import-rate:' || actor::text, 0));
  if (select count(*) from nuet_private.question_import_batches b where b.actor_id = actor
    and b.created_at > clock_timestamp() - interval '1 hour') >= 12 then
    return nuet_private.failure('TOO_MANY_REQUESTS', request_id);
  end if;
  report := nuet_private.inspect_question_import(owner_kind, stage_id, mock_paper_id, mock_section_code, rows_json);
  insert into nuet_private.question_import_batches (actor_id, owner_kind, stage_id, mock_paper_id, mock_section_code,
    staging_request_id, rows_json, manifest_hash, report)
  values (actor, owner_kind, stage_id, mock_paper_id, mock_section_code, request_id, rows_json,
    sha256(convert_to(jsonb_build_array(actor, payload, report)::text, 'UTF8')), report)
  returning * into batch;
  reply := jsonb_build_object('batch_id', batch.id, 'manifest_hash', encode(batch.manifest_hash, 'hex')) || report;
  perform nuet_private.save_request(actor, 'question_import_stage', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when foreign_key_violation or check_violation then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

create function nuet_api.admin_commit_import(batch_id uuid, manifest_hash text, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(batch_id, manifest_hash);
  batch nuet_private.question_import_batches%rowtype;
  report jsonb;
  entry jsonb;
  item jsonb;
  imported jsonb := '[]'::jsonb;
  reply jsonb;
begin
  actor := nuet_private.content_actor(true);
  reply := nuet_private.request_replay(actor, 'question_import_commit', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  select * into batch from nuet_private.question_import_batches where id = batch_id and actor_id = actor for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if encode(batch.manifest_hash, 'hex') is distinct from manifest_hash then
    return nuet_private.failure('REVISION_CONFLICT', request_id);
  end if;
  if batch.commit_receipt is not null then
    perform nuet_private.save_request(actor, 'question_import_commit', request_id, payload, batch.commit_receipt);
    return nuet_private.success(batch.commit_receipt, request_id);
  end if;
  if (batch.report->>'valid')::boolean is distinct from true then
    return nuet_private.failure('VALIDATION_ERROR', request_id, batch.report);
  end if;
  -- Serialize imports in the same owner scope. Atomic revalidation rejects a newly introduced duplicate.
  perform nuet_private.lock_question_scope(batch.owner_kind, batch.stage_id, batch.mock_paper_id, batch.mock_section_code);
  report := nuet_private.inspect_question_import(batch.owner_kind, batch.stage_id, batch.mock_paper_id,
    batch.mock_section_code, batch.rows_json);
  if report <> batch.report then return nuet_private.failure('REVISION_CONFLICT', request_id, report); end if;
  for entry in select value from jsonb_array_elements(batch.rows_json) loop
    item := nuet_private.write_question_draft(null, batch.owner_kind, batch.stage_id, batch.mock_paper_id,
      batch.mock_section_code, entry->'draft', 0, gen_random_uuid());
    imported := imported || jsonb_build_array(item || jsonb_build_object('question_ref', entry->>'question_ref'));
  end loop;
  reply := jsonb_build_object('batch_id', batch.id, 'items', imported, 'count', jsonb_array_length(imported));
  update nuet_private.question_import_batches set committed_at = clock_timestamp(), commit_receipt = reply where id = batch.id;
  perform nuet_private.content_audit(actor, 'question.import', 'question_import', batch.id, request_id,
    jsonb_build_object('count', jsonb_array_length(imported), 'owner_kind', batch.owner_kind, 'manifest_hash', manifest_hash));
  perform nuet_private.save_request(actor, 'question_import_commit', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or foreign_key_violation or not_null_violation or invalid_text_representation
    or numeric_value_out_of_range then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

grant execute on function nuet_private.import_normalized_blocks(jsonb), nuet_private.question_import_fingerprint(jsonb,jsonb),
  nuet_private.validate_import_question(jsonb,text,uuid,text),
  nuet_private.inspect_question_import(text,uuid,uuid,text,jsonb) to nuet_content_owner;
alter function nuet_api.admin_import_stage(text,jsonb,uuid,uuid,uuid,text) owner to nuet_content_owner;
alter function nuet_api.admin_commit_import(uuid,text,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_import_stage(text,jsonb,uuid,uuid,uuid,text),
  nuet_api.admin_commit_import(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_import_stage(text,jsonb,uuid,uuid,uuid,text),
  nuet_api.admin_commit_import(uuid,text,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
