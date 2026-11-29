begin;

grant create on schema nuet_api to nuet_content_owner;
grant update (status, live_revision_id) on nuet_private.questions to nuet_content_owner;

create table nuet_private.publication_reviews (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references nuet_private.accounts(id) on delete restrict,
  entity_kind text not null check (entity_kind in ('question', 'taxonomy', 'stage', 'path', 'mock', 'word', 'correction')),
  entity_id uuid not null,
  operation text not null check (operation in ('publish', 'archive', 'restore', 'withdraw', 'correct', 'reorder')),
  expected_revision bigint not null check (expected_revision >= 1),
  manifest jsonb not null check (jsonb_typeof(manifest) = 'object'),
  manifest_hash bytea not null check (octet_length(manifest_hash) = 32),
  reason text not null check (length(btrim(reason)) between 6 and 500),
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at + interval '20 minutes'),
  check (consumed_at is null or consumed_at between created_at and expires_at)
);
create index publication_actor_expiry_idx on nuet_private.publication_reviews (actor_id, expires_at);
alter table nuet_private.publication_reviews enable row level security;
create policy content_own_reviews on nuet_private.publication_reviews to nuet_content_owner
  using (actor_id = (select auth.uid()) and (select nuet_private.has_content_role(true)))
  with check (actor_id = (select auth.uid()) and (select nuet_private.has_content_role(true)));
grant select, insert on nuet_private.publication_reviews to nuet_content_owner;
grant update (consumed_at) on nuet_private.publication_reviews to nuet_content_owner;
grant update (semantic_epoch) on nuet_private.question_versions to nuet_content_owner;

-- Classification and the key cannot change while retaining an assessment epoch.
create function nuet_private.same_assessment_classification(left_id uuid, right_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select l.subject_id = r.subject_id and l.topic_id is not distinct from r.topic_id
      and lk.correct_option_id = rk.correct_option_id
      and (select array_agg(option->>'id' order by option->>'id') from jsonb_array_elements(l.option_blocks) c(option))
        = (select array_agg(option->>'id' order by option->>'id') from jsonb_array_elements(r.option_blocks) c(option))
    from nuet_private.question_versions l
    join nuet_private.question_keys lk on lk.revision_id = l.id
    cross join nuet_private.question_versions r
    join nuet_private.question_keys rk on rk.revision_id = r.id
    where l.id = left_id and r.id = right_id and l.question_id = r.question_id
  ), false)
$$;

create or replace function nuet_private.validate_question_version() returns trigger
language plpgsql set search_path = '' as $$
declare
  owner nuet_private.questions%rowtype;
  epoch integer;
begin
  if tg_op = 'DELETE' then
    raise exception 'Question snapshots are append-only' using errcode = '23514';
  elsif tg_op = 'UPDATE' then
    if old.immutable_at is not null or new.immutable_at is null
      or to_jsonb(new) - array['immutable_at', 'semantic_epoch']
        is distinct from to_jsonb(old) - array['immutable_at', 'semantic_epoch'] then
      raise exception 'Question snapshots are append-only' using errcode = '23514';
    end if;
    if new.semantic_epoch <> old.semantic_epoch then
      select live.semantic_epoch into epoch from nuet_private.questions q
        join nuet_private.question_versions live on live.id = q.live_revision_id
        where q.id = new.question_id and nuet_private.same_assessment_classification(old.id, live.id);
      if epoch is distinct from new.semantic_epoch then
        raise exception 'A changed assessment requires a new epoch' using errcode = '23514';
      end if;
    end if;
    if not new.rights_confirmed or not nuet_private.valid_safe_blocks(new.explanation_blocks)
      or not exists (select 1 from nuet_private.question_keys where revision_id = new.id)
      or exists (
        select 1 from nuet_private.question_block_assets(new.prompt_blocks, new.option_blocks, new.explanation_blocks) ref
        left join nuet_private.question_assets linked on linked.revision_id = new.id
          and linked.asset_id = ref.asset_id and linked.purpose = ref.purpose
        left join nuet_private.assets asset on asset.id = linked.asset_id
        where asset.state is distinct from 'ready'
      ) then
      raise exception 'Question publication requires approved rights, explanation, key and ready assets' using errcode = '23514';
    end if;
    new.immutable_at := clock_timestamp();
    return new;
  end if;
  if new.immutable_at is not null then
    raise exception 'New question snapshots must start as drafts' using errcode = '23514';
  end if;
  select * into owner from nuet_private.questions where id = new.question_id;
  if owner.owner_kind = 'bank' and new.topic_id is null
    or owner.owner_kind = 'stage' and not exists (
      select 1 from nuet_private.stages stage join nuet_private.paths path on path.id = stage.path_id
        where stage.id = owner.stage_id and path.subject_id = new.subject_id
    )
    or owner.owner_kind = 'mock' and not exists (
      select 1 from nuet_private.subjects subject where subject.id = new.subject_id
        and subject.exam_section_code = owner.mock_section_code
    )
  then
    raise exception 'Question classification conflicts with its owner' using errcode = '23514';
  end if;
  new.content_digest := sha256(convert_to(jsonb_build_array(new.subject_id, new.topic_id, new.difficulty,
    new.prompt_blocks, new.option_blocks, new.explanation_blocks, new.source, new.license,
    new.rights_confirmed, new.access_tier)::text, 'UTF8'));
  return new;
end
$$;

create function nuet_private.question_publication_manifest(identity nuet_private.questions, operation text,
  snapshot_id uuid, semantic_change boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  snapshot nuet_private.question_versions%rowtype;
  assessment bytea;
  assets jsonb := '[]'::jsonb;
  findings text[] := '{}';
  epoch integer;
begin
  if identity.status = 'withdrawn'
    or operation = 'archive' and identity.status = 'archived'
    or operation = 'restore' and identity.status <> 'archived'
  then findings := array_append(findings, 'INVALID_LIFECYCLE_STATE'); end if;
  if operation in ('publish', 'restore') then
    select * into snapshot from nuet_private.question_versions where id = snapshot_id and question_id = identity.id;
    if not found then
      findings := array_append(findings, 'REVISION_NOT_FOUND');
    else
      select assessment_digest into assessment from nuet_private.question_keys where revision_id = snapshot.id;
      if assessment is null then findings := array_append(findings, 'KEY_MISSING'); end if;
      select coalesce(jsonb_agg(jsonb_build_array(ref.purpose, ref.asset_id, a.state, encode(a.content_sha256, 'hex'))
        order by ref.purpose, ref.asset_id), '[]')
      into assets
      from nuet_private.question_block_assets(snapshot.prompt_blocks, snapshot.option_blocks, snapshot.explanation_blocks) ref
      left join nuet_private.question_assets link on link.revision_id = snapshot.id
        and link.purpose = ref.purpose and link.asset_id = ref.asset_id
      left join nuet_private.assets a on a.id = link.asset_id;
      if operation = 'publish' then
        if snapshot.id is distinct from identity.draft_revision_id or snapshot.immutable_at is not null then
          findings := array_append(findings, 'DRAFT_REQUIRED');
        end if;
        if not snapshot.rights_confirmed then findings := array_append(findings, 'RIGHTS_REQUIRED'); end if;
        if not nuet_private.valid_safe_blocks(snapshot.explanation_blocks) then
          findings := array_append(findings, 'EXPLANATION_REQUIRED');
        end if;
        if exists (select 1 from jsonb_array_elements(assets) ref where ref->>2 is distinct from 'ready') then
          findings := array_append(findings, 'ASSET_NOT_READY');
        end if;
        if not exists (select 1 from nuet_private.subjects s where s.id = snapshot.subject_id and s.active)
          or (snapshot.topic_id is not null and not exists (
            select 1 from nuet_private.topics t where t.id = snapshot.topic_id and t.status = 'active'
          )) then findings := array_append(findings, 'INACTIVE_TAXONOMY'); end if;
        if exists (select 1 from nuet_private.stages s join nuet_private.paths p on p.id = s.path_id
          where s.id = identity.stage_id and (s.status = 'archived' or p.status = 'archived'))
          or exists (select 1 from nuet_private.mock_papers p where p.id = identity.mock_paper_id and p.status = 'archived')
        then findings := array_append(findings, 'ARCHIVED_OWNER'); end if;
        if not semantic_change then
          if not nuet_private.same_assessment_classification(snapshot.id, identity.live_revision_id) then
            findings := array_append(findings, 'COSMETIC_CLASSIFICATION_MISMATCH');
          else
            select semantic_epoch into epoch from nuet_private.question_versions where id = identity.live_revision_id;
          end if;
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('question_id', identity.id, 'revision', identity.change_revision,
    'operation', operation, 'current_status', identity.status, 'owner_kind', identity.owner_kind,
    'stage_id', identity.stage_id, 'mock_paper_id', identity.mock_paper_id, 'mock_section_code', identity.mock_section_code,
    'live_revision_id', identity.live_revision_id, 'draft_revision_id', identity.draft_revision_id,
    'snapshot_id', snapshot_id, 'version', snapshot.version_no, 'semantic_change', semantic_change,
    'next_epoch', coalesce(epoch, snapshot.semantic_epoch), 'access_tier', snapshot.access_tier,
    'content_hash', encode(snapshot.content_digest, 'hex'), 'assessment_hash', encode(assessment, 'hex'),
    'assets', assets, 'findings', to_jsonb(findings));
end
$$;

create function nuet_api.admin_review_publish(entity_kind text, entity_id uuid, expected_revision bigint,
  reason text, operation text default 'publish', source_revision_id uuid default null,
  semantic_change boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  identity nuet_private.questions%rowtype;
  candidate uuid;
  snapshot jsonb;
  review nuet_private.publication_reviews%rowtype;
begin
  actor := nuet_private.content_actor(false, true);
  if entity_kind is distinct from 'question' or entity_id is null or expected_revision is null
    or operation is null or operation not in ('publish', 'archive', 'restore', 'withdraw')
    or (operation <> 'restore' and source_revision_id is not null) or semantic_change is null
    or reason is null or length(btrim(reason)) not between 6 and 500
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  select * into identity from nuet_private.questions where id = entity_id for share;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  if identity.change_revision <> expected_revision then
    return nuet_private.failure('REVISION_CONFLICT', null, jsonb_build_object('revision', identity.change_revision));
  end if;
  candidate := case operation when 'publish' then identity.draft_revision_id
    when 'restore' then coalesce(source_revision_id, identity.live_revision_id, (
      select v.id from nuet_private.question_versions v where v.question_id = identity.id order by v.version_no desc limit 1
    )) end;
  snapshot := nuet_private.question_publication_manifest(identity, operation, candidate, semantic_change);
  if snapshot->'findings' <> '[]'::jsonb then
    return nuet_private.success(jsonb_build_object('manifest', snapshot, 'review_id', null, 'manifest_hash', null));
  end if;
  insert into nuet_private.publication_reviews (actor_id, entity_kind, entity_id, operation, expected_revision,
    manifest, manifest_hash, reason, expires_at)
  values (actor, 'question', identity.id, operation, expected_revision, snapshot,
    sha256(convert_to(jsonb_build_array(actor, btrim(reason), snapshot)::text, 'UTF8')),
    btrim(reason), statement_timestamp() + interval '15 minutes')
  returning * into review;
  return nuet_private.success(jsonb_build_object('review_id', review.id, 'manifest', snapshot,
    'manifest_hash', encode(review.manifest_hash, 'hex'), 'expires_at', review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.apply_question_review(review_id uuid, manifest_hash text,
  expected_revision bigint, request_id uuid, operation text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(review_id, manifest_hash, expected_revision, operation);
  review nuet_private.publication_reviews%rowtype;
  identity nuet_private.questions%rowtype;
  snapshot nuet_private.question_versions%rowtype;
  computed jsonb;
  result jsonb;
  new_draft uuid;
  applied_at timestamptz;
begin
  actor := nuet_private.content_actor(true, true);
  result := nuet_private.request_replay(actor, 'question_review_apply', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  select * into review from nuet_private.publication_reviews r
    where r.id = review_id and r.actor_id = actor and r.entity_kind = 'question' and r.operation = $5 for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  select * into strict identity from nuet_private.questions where id = review.entity_id for update;
  applied_at := clock_timestamp();
  if review.expires_at <= applied_at or review.consumed_at is not null or review.expected_revision is distinct from expected_revision
    or identity.change_revision is distinct from expected_revision
    or encode(review.manifest_hash, 'hex') is distinct from manifest_hash then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', identity.change_revision));
  end if;
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED', request_id); end if;
  computed := nuet_private.question_publication_manifest(identity, operation, (review.manifest->>'snapshot_id')::uuid,
    (review.manifest->>'semantic_change')::boolean);
  if computed <> review.manifest or computed->'findings' <> '[]'::jsonb then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', identity.change_revision));
  end if;
  if operation = 'publish' then
    update nuet_private.question_versions set immutable_at = applied_at,
      semantic_epoch = (computed->>'next_epoch')::integer where id = identity.draft_revision_id;
    update nuet_private.questions set live_revision_id = draft_revision_id, draft_revision_id = null, status = 'published',
      change_revision = change_revision + 1, updated_at = applied_at where id = identity.id returning * into identity;
  elsif operation = 'restore' then
    select * into strict snapshot from nuet_private.question_versions where id = (computed->>'snapshot_id')::uuid;
    insert into nuet_private.question_versions (question_id, version_no, semantic_epoch, subject_id, topic_id,
      difficulty, prompt_blocks, option_blocks, explanation_blocks, source, license, rights_confirmed, access_tier, created_by)
    select identity.id, (select max(version_no) + 1 from nuet_private.question_versions where question_id = identity.id),
      coalesce((select v.semantic_epoch + 1 from nuet_private.question_versions v where v.id = identity.live_revision_id), 1),
      snapshot.subject_id, snapshot.topic_id, snapshot.difficulty, snapshot.prompt_blocks, snapshot.option_blocks,
      snapshot.explanation_blocks, snapshot.source, snapshot.license, snapshot.rights_confirmed, snapshot.access_tier, actor
    returning id into new_draft;
    insert into nuet_private.question_keys (revision_id, correct_option_id)
      select new_draft, correct_option_id from nuet_private.question_keys where revision_id = snapshot.id;
    insert into nuet_private.question_assets (revision_id, asset_id, purpose)
      select new_draft, asset_id, purpose from nuet_private.question_assets where revision_id = snapshot.id;
    update nuet_private.questions set draft_revision_id = new_draft,
      change_revision = change_revision + 1, updated_at = applied_at where id = identity.id returning * into identity;
  else
    update nuet_private.questions set status = case when operation = 'archive' then 'archived' else 'withdrawn' end,
      draft_revision_id = null,
      change_revision = change_revision + 1, updated_at = applied_at where id = identity.id returning * into identity;
  end if;
  update nuet_private.publication_reviews set consumed_at = applied_at where id = review.id;
  result := jsonb_build_object('id', identity.id, 'revision', identity.change_revision, 'status', identity.status,
    'bank_number', identity.bank_number, 'revision_id', coalesce(identity.draft_revision_id, identity.live_revision_id));
  perform nuet_private.content_audit(actor, 'question.' || operation, 'question', identity.id, request_id,
    jsonb_build_object('previous_revision', review.expected_revision, 'status', identity.status,
      'revision', identity.change_revision, 'snapshot_id', result->'revision_id', 'manifest_hash', manifest_hash), review.reason);
  perform nuet_private.save_request(actor, 'question_review_apply', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

create function nuet_api.admin_publish(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.apply_question_review(review_id, manifest_hash, expected_revision, request_id, 'publish');
create function nuet_api.admin_archive(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.apply_question_review(review_id, manifest_hash, expected_revision, request_id, 'archive');
create function nuet_api.admin_restore(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.apply_question_review(review_id, manifest_hash, expected_revision, request_id, 'restore');
create function nuet_api.admin_withdraw_question(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
returns jsonb language sql security definer set search_path = ''
return nuet_private.apply_question_review(review_id, manifest_hash, expected_revision, request_id, 'withdraw');

grant execute on function nuet_private.same_assessment_classification(uuid,uuid),
  nuet_private.question_publication_manifest(nuet_private.questions,text,uuid,boolean),
  nuet_private.apply_question_review(uuid,text,bigint,uuid,text) to nuet_content_owner;
alter function nuet_api.admin_review_publish(text,uuid,bigint,text,text,uuid,boolean) owner to nuet_content_owner;
alter function nuet_api.admin_publish(uuid,text,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_archive(uuid,text,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_restore(uuid,text,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_withdraw_question(uuid,text,bigint,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_review_publish(text,uuid,bigint,text,text,uuid,boolean),
  nuet_api.admin_publish(uuid,text,bigint,uuid), nuet_api.admin_archive(uuid,text,bigint,uuid),
  nuet_api.admin_restore(uuid,text,bigint,uuid), nuet_api.admin_withdraw_question(uuid,text,bigint,uuid)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_review_publish(text,uuid,bigint,text,text,uuid,boolean),
  nuet_api.admin_publish(uuid,text,bigint,uuid), nuet_api.admin_archive(uuid,text,bigint,uuid),
  nuet_api.admin_restore(uuid,text,bigint,uuid), nuet_api.admin_withdraw_question(uuid,text,bigint,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
