begin;

create function nuet_private.current_session_mfa(actor uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select (auth.jwt()->>'aal')='aal2' and exists (
    select 1 from auth.sessions s join auth.mfa_amr_claims m on m.session_id=s.id
    where s.id=(auth.jwt()->>'session_id')::uuid and s.user_id=actor and s.aal::text='aal2'
      and m.authentication_method in ('totp','phone','webauthn','mfa')
  )
$$;

create function nuet_private.publication_actor(write_action boolean, sensitive boolean) returns uuid
language plpgsql set search_path='' as $$
declare actor uuid;
begin
  if sensitive then return nuet_private.content_actor(write_action,true); end if;
  actor:=nuet_private.content_actor(write_action,false);
  if not nuet_private.has_content_role(true) then
    raise exception using errcode='NX001',message='PERMISSION_DENIED';
  end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then
    raise exception using errcode='NX001',message='MFA_REQUIRED';
  end if;
  return actor;
end
$$;

create function nuet_private.check_publication_policy(review nuet_private.publication_reviews) returns void
language plpgsql set search_path='' as $$
declare sensitive boolean;
begin
  if review.operation<>'publish' then
    sensitive:=true;
  elsif review.entity_kind='question' then
    select (previous.source,previous.license,previous.rights_confirmed,previous.access_tier)
      is distinct from (draft.source,draft.license,draft.rights_confirmed,draft.access_tier) into sensitive
    from nuet_private.questions q join nuet_private.question_versions previous on previous.id=q.live_revision_id
    join nuet_private.question_versions draft on draft.id=q.draft_revision_id where q.id=review.entity_id;
  elsif review.entity_kind='word' then
    select (previous.source,previous.license,previous.rights_confirmed,previous.access_tier)
      is distinct from (draft.source,draft.license,draft.rights_confirmed,draft.access_tier) into sensitive
    from nuet_private.words w join nuet_private.word_versions previous on previous.id=w.live_version_id
    join nuet_private.word_versions draft on draft.id=w.draft_version_id where w.id=review.entity_id;
  elsif review.entity_kind='mock' then
    select (previous.format_id,previous.access_tier,previous.preview_enabled)
      is distinct from (draft.format_id,draft.access_tier,draft.preview_enabled) into sensitive
    from nuet_private.mock_papers p join nuet_private.mock_versions previous on previous.id=p.live_version_id
    join nuet_private.mock_versions draft on draft.id=p.draft_version_id where p.id=review.entity_id;
  elsif review.entity_kind='path' then
    sensitive:=review.manifest->'removed_stage_ids'<>'[]'::jsonb or exists (
      select 1 from nuet_private.paths p
      join nuet_private.path_version_stages link on link.path_version_id=p.live_version_id
      join nuet_private.stage_versions prev on prev.id=link.stage_version_id
      cross join lateral jsonb_array_elements(review.manifest->'stages') entry
      where p.id=review.entity_id and link.stage_id=(entry->>'stage_id')::uuid
        and (link.position,link.required_stage_id,prev.threshold_bp,prev.access_tier) is distinct from
        ((entry->>'position')::integer,(entry->>'required_stage_id')::uuid,(entry->>'threshold_bp')::integer,entry->>'access_tier')
    );
  end if;
  if sensitive then
    if review.reason='Standard publication' then
      raise exception using errcode='NX001',message='REASON_REQUIRED';
    end if;
    if not nuet_private.recent_auth(true) then
      raise exception using errcode='NX001',message='MFA_REQUIRED';
    end if;
  end if;
end
$$;

revoke all on function nuet_private.current_session_mfa(uuid),nuet_private.publication_actor(boolean,boolean),
  nuet_private.check_publication_policy(nuet_private.publication_reviews) from public,anon,authenticated,service_role;
grant execute on function nuet_private.current_session_mfa(uuid),nuet_private.publication_actor(boolean,boolean),
  nuet_private.check_publication_policy(nuet_private.publication_reviews) to nuet_content_owner;



create or replace function nuet_api.admin_review_publish(entity_kind text, entity_id uuid, expected_revision bigint,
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
  actor := nuet_private.publication_actor(false,operation is distinct from 'publish');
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

create or replace function nuet_private.apply_question_review(review_id uuid, manifest_hash text,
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
  actor := nuet_private.publication_actor(true,operation<>'publish');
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
  perform nuet_private.check_publication_policy(review);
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

create or replace function nuet_api.admin_review_path(path_id uuid, ordered_stage_ids uuid[], expected_revision bigint, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  path nuet_private.paths%rowtype;
  manifest jsonb;
  review nuet_private.publication_reviews%rowtype;
begin
  actor := nuet_private.publication_actor(false,false);
  if path_id is null or ordered_stage_ids is null or cardinality(ordered_stage_ids) not between 1 and 100
    or cardinality(ordered_stage_ids) <> (select count(distinct id) from unnest(ordered_stage_ids) as input(id))
    or reason is null or length(btrim(reason)) not between 6 and 500
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  perform nuet_private.lock_path(path_id);
  select * into path from nuet_private.paths where id = path_id and status <> 'archived' for share;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  if path.change_revision is distinct from expected_revision then
    return nuet_private.failure('REVISION_CONFLICT',null,jsonb_build_object('revision',path.change_revision)); end if;
  manifest := nuet_private.fixed_path_manifest(path,ordered_stage_ids);
  if manifest->'findings' <> '[]'::jsonb then return nuet_private.success(
    jsonb_build_object('review_id',null,'manifest_hash',null,'manifest',manifest)); end if;
  insert into nuet_private.publication_reviews(actor_id,entity_kind,entity_id,operation,expected_revision,
    manifest,manifest_hash,reason,expires_at)
  values (actor,'path',path.id,'publish',expected_revision,manifest,
    sha256(convert_to(jsonb_build_array(actor,btrim(reason),manifest)::text,'UTF8')),
    btrim(reason),statement_timestamp()+interval '15 minutes') returning * into review;
  return nuet_private.success(jsonb_build_object('review_id',review.id,'manifest_hash',encode(review.manifest_hash,'hex'),
    'manifest',manifest,'expires_at',review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.admin_publish_path(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  path nuet_private.paths%rowtype;
  review nuet_private.publication_reviews%rowtype;
  path_version uuid;
  manifest_rows jsonb;
  requested jsonb;
  ordered uuid[];
  applied_at timestamptz;
  payload jsonb := jsonb_build_array(review_id,manifest_hash,expected_revision);
  reply jsonb;
begin
  actor := nuet_private.publication_actor(true,false);
  reply := nuet_private.request_replay(actor,'publish_path',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into review from nuet_private.publication_reviews r where r.id = review_id and r.actor_id = actor
    and r.entity_kind = 'path' and r.operation = 'publish' for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  perform nuet_private.lock_path(review.entity_id);
  select * into strict path from nuet_private.paths where id = review.entity_id for update;
  applied_at := clock_timestamp();
  if review.consumed_at is not null or review.expires_at <= applied_at or path.change_revision is distinct from expected_revision
    or encode(review.manifest_hash,'hex') is distinct from manifest_hash or review.expected_revision is distinct from expected_revision
  then return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',path.change_revision)); end if;
  perform nuet_private.check_publication_policy(review);
  select array_agg((entry->>'stage_id')::uuid order by ordinality) into ordered
  from jsonb_array_elements(review.manifest->'stages') with ordinality as stages(entry,ordinality);
  manifest_rows := nuet_private.fixed_path_manifest(path,ordered);
  if manifest_rows <> review.manifest then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',path.change_revision)); end if;
  insert into nuet_private.path_versions(path_id,version_no,title,manifest_digest,created_by)
    select path.id,coalesce(max(v.version_no),0)+1,path.title,review.manifest_hash,actor
    from nuet_private.path_versions v where v.path_id = path.id returning id into path_version;
  for requested in select entry from jsonb_array_elements(manifest_rows->'stages') as stages(entry) loop
    update nuet_private.stage_versions set immutable_at = applied_at
      where id = (requested->>'stage_version_id')::uuid and immutable_at is null;
    insert into nuet_private.path_version_stages(path_version_id,stage_id,stage_version_id,position,required_stage_id)
      values (path_version,(requested->>'stage_id')::uuid,(requested->>'stage_version_id')::uuid,
        (requested->>'position')::integer,(requested->>'required_stage_id')::uuid);
    update nuet_private.stages set status = 'published',live_version_id = (requested->>'stage_version_id')::uuid,
      draft_version_id = null,change_revision = change_revision+1,updated_at = applied_at
      where id = (requested->>'stage_id')::uuid;
  end loop;
  update nuet_private.stages set status = 'archived',change_revision = change_revision+1,updated_at = applied_at
    where path_id = path.id and status = 'published' and not (id = any(ordered));
  update nuet_private.path_versions set immutable_at = applied_at where id = path_version;
  update nuet_private.paths set status = 'published',live_version_id = path_version,
    change_revision = change_revision+1,updated_at = applied_at where id = path.id returning * into path;
  update nuet_private.publication_reviews set consumed_at = applied_at where id = review.id;
  reply := jsonb_build_object('id',path.id,'revision',path.change_revision,'path_version_id',path_version);
  perform nuet_private.content_audit(actor,'path.publish','path',path.id,request_id,
    jsonb_build_object('revision',path.change_revision,'path_version_id',path_version,
      'manifest_hash',manifest_hash,'removed_stage_ids',manifest_rows->'removed_stage_ids'),review.reason);
  perform nuet_private.save_request(actor,'publish_path',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create or replace function nuet_api.admin_review_mock(paper_id uuid,expected_revision bigint,reason text,operation text default 'publish')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; paper nuet_private.mock_papers%rowtype; review nuet_private.publication_reviews%rowtype; manifest jsonb;
begin
  actor:=nuet_private.publication_actor(false,operation is distinct from 'publish');
  if paper_id is null or reason is null or length(btrim(reason)) not between 6 and 500
    or operation is null or operation not in ('publish','archive') then
    return nuet_private.failure('VALIDATION_ERROR'); end if;
  select * into paper from nuet_private.mock_papers where id=paper_id for share;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  if paper.change_revision is distinct from expected_revision then
    return nuet_private.failure('REVISION_CONFLICT',null,jsonb_build_object('revision',paper.change_revision)); end if;
  if operation='archive' then
    if paper.status<>'published' then return nuet_private.failure('VALIDATION_ERROR'); end if;
    manifest:=jsonb_build_object('paper_id',paper.id,'revision',paper.change_revision,
      'version_id',paper.live_version_id,'findings','[]'::jsonb);
  else
    manifest:=nuet_private.mock_publication_manifest(paper);
  end if;
  if manifest->'findings'<>'[]'::jsonb then return nuet_private.success(
    jsonb_build_object('review_id',null,'manifest_hash',null,'manifest',manifest)); end if;
  insert into nuet_private.publication_reviews(actor_id,entity_kind,entity_id,operation,expected_revision,
    manifest,manifest_hash,reason,expires_at)
  values (actor,'mock',paper.id,operation,expected_revision,manifest,
    sha256(convert_to(jsonb_build_array(actor,operation,btrim(reason),manifest)::text,'UTF8')),
    btrim(reason),statement_timestamp()+interval '15 minutes') returning * into review;
  return nuet_private.success(jsonb_build_object('review_id',review.id,'manifest_hash',encode(review.manifest_hash,'hex'),
    'manifest',manifest,'expires_at',review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.admin_publish_mock(review_id uuid,manifest_hash text,expected_revision bigint,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid; paper nuet_private.mock_papers%rowtype; review nuet_private.publication_reviews%rowtype;
  manifest jsonb; snapshot jsonb; applied_at timestamptz;
  payload jsonb:=jsonb_build_array(review_id,manifest_hash,expected_revision); reply jsonb;
begin
  actor:=nuet_private.publication_actor(true,false);
  reply:=nuet_private.request_replay(actor,'mock_publish',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into review from nuet_private.publication_reviews r where r.id=review_id and r.actor_id=actor
    and r.entity_kind='mock' and r.operation='publish' for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into strict paper from nuet_private.mock_papers where id=review.entity_id for update;
  perform 1 from nuet_private.questions q where q.id in (
    select pin.question_id from nuet_private.mock_questions pin where pin.mock_version_id=paper.draft_version_id
  ) order by q.id for update;
  applied_at:=clock_timestamp();
  if review.consumed_at is not null or review.expires_at<=applied_at or paper.change_revision is distinct from expected_revision
    or review.expected_revision is distinct from expected_revision or encode(review.manifest_hash,'hex') is distinct from manifest_hash
  then return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',paper.change_revision)); end if;
  perform nuet_private.check_publication_policy(review);
  manifest:=nuet_private.mock_publication_manifest(paper);
  if manifest<>review.manifest then return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  for snapshot in select value from jsonb_array_elements(manifest->'snapshots') loop
    if not (snapshot->>'frozen')::boolean then
      update nuet_private.question_versions set immutable_at=applied_at where id=(snapshot->>'snapshot_id')::uuid;
      update nuet_private.questions set status='published',live_revision_id=(snapshot->>'snapshot_id')::uuid,
        draft_revision_id=null,change_revision=change_revision+1,updated_at=applied_at where id=(snapshot->>'id')::uuid;
    end if;
  end loop;
  update nuet_private.mock_versions set immutable_at=applied_at,manifest_digest=review.manifest_hash where id=paper.draft_version_id;
  update nuet_private.mock_papers set status='published',live_version_id=draft_version_id,draft_version_id=null,
    change_revision=change_revision+1,updated_at=applied_at where id=paper.id returning * into paper;
  update nuet_private.publication_reviews set consumed_at=applied_at where id=review.id;
  reply:=jsonb_build_object('id',paper.id,'revision',paper.change_revision,'version_id',paper.live_version_id);
  perform nuet_private.content_audit(actor,'mock.publish','mock',paper.id,request_id,
    jsonb_build_object('revision',paper.change_revision,'version_id',paper.live_version_id,'manifest_hash',manifest_hash),review.reason);
  perform nuet_private.save_request(actor,'mock_publish',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

create or replace function nuet_api.admin_review_word(word_id uuid,expected_revision bigint,operation text,reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; identity nuet_private.words%rowtype; candidate nuet_private.word_versions%rowtype;
  review nuet_private.publication_reviews%rowtype; manifest jsonb; selected uuid;
begin
  actor:=nuet_private.publication_actor(false,operation is distinct from 'publish');
  if word_id is null or operation is null or operation not in ('publish','archive')
    or reason is null or length(btrim(reason)) not between 6 and 500 then return nuet_private.failure('VALIDATION_ERROR'); end if;
  select * into identity from nuet_private.words where id=word_id for share;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  if identity.change_revision is distinct from expected_revision then return nuet_private.failure('REVISION_CONFLICT'); end if;
  selected:=case operation when 'publish' then identity.draft_version_id else identity.live_version_id end;
  select * into candidate from nuet_private.word_versions v where v.id=selected;
  if not found or (operation='publish' and (not candidate.rights_confirmed or candidate.immutable_at is not null)) or
     (operation='archive' and identity.status<>'published') then
    return nuet_private.failure('VALIDATION_ERROR'); end if;
  manifest:=jsonb_build_object('term',candidate.term,'access',candidate.access_tier,'version_id',selected,'version',candidate.version_no);
  insert into nuet_private.publication_reviews(actor_id,entity_kind,entity_id,operation,expected_revision,
    manifest,manifest_hash,reason,expires_at)
  values(actor,'word',identity.id,operation,expected_revision,manifest,
    sha256(convert_to(jsonb_build_array(actor,identity.id,expected_revision,operation,btrim(reason),manifest)::text,'UTF8')),
    btrim(reason),statement_timestamp()+interval '15 minutes') returning * into review;
  return nuet_private.success(jsonb_build_object('review_id',review.id,'manifest',manifest,
    'manifest_hash',encode(review.manifest_hash,'hex'),'expires_at',review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.admin_apply_word_review(review_id uuid,manifest_hash text,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid; identity nuet_private.words%rowtype; review nuet_private.publication_reviews%rowtype;
  applied_at timestamptz; payload jsonb:=jsonb_build_array(review_id,manifest_hash); reply jsonb;
begin
  actor:=nuet_private.publication_actor(true,false);
  reply:=nuet_private.request_replay(actor,'vocab_apply_word',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into review from nuet_private.publication_reviews r where r.id=review_id and r.actor_id=actor
    and r.entity_kind='word' and r.operation in ('publish','archive') for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into strict identity from nuet_private.words w where w.id=review.entity_id for update;
  applied_at:=clock_timestamp();
  if review.expires_at<=applied_at or review.consumed_at is not null or review.expected_revision<>identity.change_revision
    or encode(review.manifest_hash,'hex') is distinct from manifest_hash
  then return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',identity.change_revision)); end if;
  perform nuet_private.check_publication_policy(review);
  if review.operation='publish' then
    update nuet_private.word_versions v set immutable_at=applied_at where id=identity.draft_version_id;
    update nuet_private.words set status='published',live_version_id=draft_version_id,draft_version_id=null,
      change_revision=change_revision+1,updated_at=applied_at where id=identity.id returning * into identity;
  else
    update nuet_private.words set status='archived',change_revision=change_revision+1,updated_at=applied_at
      where id=identity.id returning * into identity;
  end if;
  update nuet_private.publication_reviews r set consumed_at=applied_at where r.id=review.id;
  reply:=jsonb_build_object('id',identity.id,'revision',identity.change_revision,'status',identity.status);
  perform nuet_private.content_audit(actor,'vocab.word_'||review.operation,'word',identity.id,request_id,reply,review.reason);
  perform nuet_private.save_request(actor,'vocab_apply_word',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

grant create on schema nuet_api to nuet_content_owner;

create function nuet_api.publish_content(kind text,entity_id uuid,expected_revision bigint,
  request_id uuid,stage_ids uuid[] default null,reason text default null,semantic_change boolean default true) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; review jsonb; result jsonb; review_id uuid; digest text;
  note text:=coalesce(nullif(btrim(reason),''),'Standard publication');
  payload jsonb:=jsonb_build_array(kind,entity_id,expected_revision,stage_ids,note,semantic_change);
begin
  actor:=nuet_private.publication_actor(false,false);
  if kind is null or kind not in ('question','path','mock','word') or entity_id is null
    or expected_revision is null or semantic_change is null or (kind='path')<>(stage_ids is not null)
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  result:=nuet_private.request_replay(actor,'publish_content',request_id,payload);
  if result is not null then return result; end if;

  case kind
    when 'question' then review:=nuet_api.admin_review_publish('question',entity_id,expected_revision,note,semantic_change=>semantic_change);
    when 'path' then review:=nuet_api.admin_review_path(entity_id,stage_ids,expected_revision,note);
    when 'mock' then review:=nuet_api.admin_review_mock(entity_id,expected_revision,note);
    when 'word' then review:=nuet_api.admin_review_word(entity_id,expected_revision,'publish',note);
  end case;
  if review->>'ok'<>'true' then return review; end if;
  review_id:=(review#>>'{data,review_id}')::uuid;
  digest:=review#>>'{data,manifest_hash}';
  if review_id is null then
    return nuet_private.failure('VALIDATION_ERROR',request_id,
      jsonb_build_object('findings',review#>'{data,manifest,findings}'));
  end if;
  case kind
    when 'question' then result:=nuet_api.admin_publish(review_id,digest,expected_revision,request_id);
    when 'path' then result:=nuet_api.admin_publish_path(review_id,digest,expected_revision,request_id);
    when 'mock' then result:=nuet_api.admin_publish_mock(review_id,digest,expected_revision,request_id);
    when 'word' then result:=nuet_api.admin_apply_word_review(review_id,digest,request_id);
  end case;
  if result->>'ok'='true' then
    perform nuet_private.save_request(actor,'publish_content',request_id,payload,result);
  end if;
  return result;
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_api.publish_content(text,uuid,bigint,uuid,uuid[],text,boolean) owner to nuet_content_owner;
revoke all on function nuet_api.publish_content(text,uuid,bigint,uuid,uuid[],text,boolean) from public,anon,authenticated,service_role;
grant execute on function nuet_api.publish_content(text,uuid,bigint,uuid,uuid[],text,boolean) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;



commit;
