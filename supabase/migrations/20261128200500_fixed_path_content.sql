begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.path_versions (
  id uuid primary key default gen_random_uuid(),
  path_id uuid not null references nuet_private.paths(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  title text not null check (length(btrim(title)) between 1 and 140),
  manifest_digest bytea not null check (octet_length(manifest_digest) = 32),
  created_by uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  immutable_at timestamptz,
  unique (path_id, id),
  unique (path_id, version_no)
);

create table nuet_private.stage_versions (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid not null references nuet_private.stages(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  title text not null check (length(btrim(title)) between 1 and 140),
  description text not null check (length(description) <= 500),
  threshold_bp integer not null check (threshold_bp between 1 and 10000),
  access_tier text not null check (access_tier in ('free','premium')),
  created_by uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  immutable_at timestamptz,
  unique (stage_id, id),
  unique (stage_id, version_no)
);

create table nuet_private.stage_version_items (
  stage_version_id uuid not null references nuet_private.stage_versions(id) on delete restrict,
  position integer not null check (position between 0 and 49),
  question_id uuid not null,
  question_revision_id uuid not null,
  primary key (stage_version_id, position),
  unique (stage_version_id, question_id),
  foreign key (question_id, question_revision_id) references nuet_private.question_versions(question_id, id) on delete restrict
);

create table nuet_private.path_version_stages (
  path_version_id uuid not null references nuet_private.path_versions(id) on delete restrict,
  stage_id uuid not null,
  stage_version_id uuid not null,
  position integer not null check (position between 0 and 99),
  required_stage_id uuid,
  primary key (path_version_id, position),
  unique (path_version_id, stage_id),
  unique (path_version_id, stage_id, stage_version_id),
  foreign key (stage_id, stage_version_id) references nuet_private.stage_versions(stage_id, id) on delete restrict,
  foreign key (path_version_id, required_stage_id) references nuet_private.path_version_stages(path_version_id, stage_id)
    on delete restrict,
  check ((position = 0) = (required_stage_id is null)),
  check (required_stage_id is distinct from stage_id)
);

alter table nuet_private.paths
  add column live_version_id uuid,
  add foreign key (id, live_version_id) references nuet_private.path_versions(path_id, id) on delete restrict,
  add check (status <> 'published' or live_version_id is not null);
alter table nuet_private.stages
  add column live_version_id uuid,
  add column draft_version_id uuid,
  add foreign key (id, live_version_id) references nuet_private.stage_versions(stage_id, id) on delete restrict,
  add foreign key (id, draft_version_id) references nuet_private.stage_versions(stage_id, id) on delete restrict,
  add check (status <> 'published' or live_version_id is not null);
alter table nuet_private.practice_sessions
  add foreign key (path_version_id, stage_id, stage_version_id)
  references nuet_private.path_version_stages(path_version_id, stage_id, stage_version_id) on delete restrict;

create function nuet_private.guard_path_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Path snapshots are append-only' using errcode = '23514'; end if;
  if tg_op = 'INSERT' then
    if new.immutable_at is not null then raise exception 'Path snapshots start as drafts' using errcode = '23514'; end if;
    return new;
  end if;
  if old.immutable_at is not null or new.immutable_at is null
    or to_jsonb(new) - 'immutable_at' is distinct from to_jsonb(old) - 'immutable_at'
  then raise exception 'Path snapshots are append-only' using errcode = '23514'; end if;
  if tg_table_name = 'stage_versions' then
    if not exists (select 1 from nuet_private.stage_version_items where stage_version_id = new.id) then
      raise exception 'Published stage must contain questions' using errcode = '23514';
    end if;
  elsif not exists (select 1 from nuet_private.path_version_stages where path_version_id = new.id) then
    raise exception 'Published path must contain stages' using errcode = '23514';
  end if;
  new.immutable_at := clock_timestamp();
  return new;
end
$$;

create function nuet_private.guard_path_snapshot_item() returns trigger
language plpgsql set search_path = '' as $$
declare
  parent_path uuid;
  parent_stage uuid;
  parent_frozen timestamptz;
begin
  if tg_op <> 'INSERT' then raise exception 'Path pins are append-only' using errcode = '23514'; end if;
  if tg_table_name = 'stage_version_items' then
    select v.stage_id, v.immutable_at into parent_stage, parent_frozen
      from nuet_private.stage_versions v where v.id = new.stage_version_id for update;
    if not found or parent_frozen is not null or not exists (
      select 1 from nuet_private.questions q join nuet_private.question_versions v on v.question_id = q.id
      where q.id = new.question_id and q.owner_kind = 'stage' and q.stage_id = parent_stage
        and v.id = new.question_revision_id and v.immutable_at is not null
    ) then raise exception 'Invalid stage-owned question pin' using errcode = '23514'; end if;
  else
    select v.path_id, v.immutable_at into parent_path, parent_frozen from nuet_private.path_versions v
      where v.id = new.path_version_id for update;
    if not found or parent_frozen is not null or not exists (
      select 1 from nuet_private.stages s join nuet_private.stage_versions v on v.stage_id = s.id
      where s.id = new.stage_id and s.path_id = parent_path and v.id = new.stage_version_id and v.immutable_at is not null
    ) or (new.position > 0 and not exists (
      select 1 from nuet_private.path_version_stages p where p.path_version_id = new.path_version_id
        and p.position = new.position - 1 and p.stage_id = new.required_stage_id
    )) then raise exception 'Invalid ordered stage pin' using errcode = '23514'; end if;
  end if;
  return new;
end
$$;

create trigger path_version_snapshot before insert or update or delete on nuet_private.path_versions
  for each row execute function nuet_private.guard_path_snapshot();
create trigger stage_version_snapshot before insert or update or delete on nuet_private.stage_versions
  for each row execute function nuet_private.guard_path_snapshot();
create trigger stage_version_item_snapshot before insert or update or delete on nuet_private.stage_version_items
  for each row execute function nuet_private.guard_path_snapshot_item();
create trigger path_version_stage_snapshot before insert or update or delete on nuet_private.path_version_stages
  for each row execute function nuet_private.guard_path_snapshot_item();

do $$
declare table_name text;
begin
  foreach table_name in array array['path_versions','stage_versions','stage_version_items','path_version_stages'] loop
    execute format('alter table nuet_private.%I enable row level security', table_name);
    execute format('create policy content_staff on nuet_private.%I to nuet_content_owner
      using ((select nuet_private.has_content_role())) with check ((select nuet_private.has_content_role()))', table_name);
    execute format('grant select, insert on nuet_private.%I to nuet_content_owner', table_name);
  end loop;
end
$$;
grant update (immutable_at) on nuet_private.path_versions, nuet_private.stage_versions to nuet_content_owner;
grant insert on nuet_private.paths, nuet_private.stages to nuet_content_owner;
grant update (title,status,change_revision,updated_at,live_version_id) on nuet_private.paths to nuet_content_owner;
grant update (status,change_revision,updated_at,draft_version_id,live_version_id) on nuet_private.stages to nuet_content_owner;

create function nuet_private.lock_path(path_id uuid) returns void
language sql set search_path = ''
return pg_advisory_xact_lock(hashtextextended('nuet:path:' || path_id::text, 0));

create function nuet_api.admin_save_path(subject_id uuid, title text, expected_revision bigint, request_id uuid,
  path_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  candidate nuet_private.paths%rowtype;
  payload jsonb := jsonb_build_array(subject_id,title,expected_revision,path_id);
  reply jsonb;
begin
  actor := nuet_private.content_actor(true);
  if title is null or length(btrim(title)) not between 1 and 140 or subject_id is null then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  reply := nuet_private.request_replay(actor,'save_path',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  if path_id is null then
    if expected_revision is distinct from 0 or not exists (
      select 1 from nuet_private.subjects s where s.id = subject_id and s.active
    ) then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    insert into nuet_private.paths(subject_id,title) values (subject_id,btrim(title)) returning * into candidate;
  else
    perform nuet_private.lock_path(path_id);
    select * into candidate from nuet_private.paths where id = path_id for update;
    if not found or candidate.subject_id <> subject_id then return nuet_private.failure('NOT_FOUND',request_id); end if;
    if candidate.status = 'archived' or candidate.change_revision is distinct from expected_revision then
      return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',candidate.change_revision));
    end if;
    update nuet_private.paths set title = btrim(admin_save_path.title), change_revision = change_revision + 1,
      updated_at = clock_timestamp() where id = candidate.id returning * into candidate;
  end if;
  reply := jsonb_build_object('id',candidate.id,'revision',candidate.change_revision,'subject_id',candidate.subject_id);
  perform nuet_private.content_audit(actor,'path.save','path',candidate.id,request_id,
    jsonb_build_object('revision',candidate.change_revision));
  perform nuet_private.save_request(actor,'save_path',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when unique_violation or foreign_key_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

create function nuet_api.admin_save_stage(path_id uuid, title text, description text, threshold_bp integer, access_tier text,
  question_ids uuid[], expected_revision bigint, request_id uuid, stage_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  path nuet_private.paths%rowtype;
  stage nuet_private.stages%rowtype;
  version nuet_private.stage_versions%rowtype;
  payload jsonb := jsonb_build_array(path_id,title,description,threshold_bp,access_tier,question_ids,expected_revision,stage_id);
  reply jsonb;
  count_items integer;
begin
  actor := nuet_private.content_actor(true);
  if path_id is null or title is null or length(btrim(title)) not between 1 and 140
    or description is null or length(description) > 500 or threshold_bp is null or threshold_bp not between 1 and 10000
    or access_tier is null or access_tier not in ('free','premium') or question_ids is null or cardinality(question_ids) > 50
    or cardinality(question_ids) <> (select count(distinct question) from unnest(question_ids) as ids(question))
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply := nuet_private.request_replay(actor,'save_stage',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  perform nuet_private.lock_path(path_id);
  select * into path from nuet_private.paths where id = path_id and status <> 'archived' for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if stage_id is null then
    if expected_revision is distinct from 0 or cardinality(question_ids) <> 0 then
      return nuet_private.failure('VALIDATION_ERROR',request_id);
    end if;
    insert into nuet_private.stages(path_id) values (path.id) returning * into stage;
  else
    select * into stage from nuet_private.stages s where s.id = stage_id and s.path_id = path.id for update;
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    if stage.change_revision is distinct from expected_revision then return nuet_private.failure(
      'REVISION_CONFLICT',request_id,jsonb_build_object('revision',stage.change_revision)); end if;
  end if;
  insert into nuet_private.stage_versions(stage_id,version_no,title,description,threshold_bp,access_tier,created_by)
    select stage.id, coalesce(max(v.version_no),0)+1, btrim($2), btrim($3), $4, $5, actor
      from nuet_private.stage_versions v where v.stage_id = stage.id returning * into version;
  insert into nuet_private.stage_version_items(stage_version_id,position,question_id,question_revision_id)
    select version.id, (item.position-1)::integer, q.id, q.live_revision_id
    from unnest(question_ids) with ordinality item(id,position)
    join nuet_private.questions q on q.id = item.id and q.owner_kind = 'stage' and q.stage_id = stage.id
      and q.status = 'published' and q.live_revision_id is not null;
  get diagnostics count_items = row_count;
  if count_items <> cardinality(question_ids) then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
  update nuet_private.stages set draft_version_id = version.id, updated_at = clock_timestamp(),
    change_revision = case when stage_id is null then change_revision else change_revision + 1 end
    where id = stage.id returning * into stage;
  update nuet_private.paths set change_revision = change_revision + 1, updated_at = clock_timestamp()
    where id = path.id returning * into path;
  reply := jsonb_build_object('id',stage.id,'revision',stage.change_revision,'path_revision',path.change_revision,
    'draft_version_id',version.id,'items',count_items);
  perform nuet_private.content_audit(actor,'stage.save','stage',stage.id,request_id,
    jsonb_build_object('revision',stage.change_revision,'threshold_bp',version.threshold_bp,'items',count_items));
  perform nuet_private.save_request(actor,'save_stage',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation or foreign_key_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

create function nuet_api.admin_stage_list(path_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor();
  return nuet_private.success(jsonb_build_object(
    'paths', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('subject',s.code,
      'published_title',lv.title,'published_order',coalesce((select jsonb_agg(link.stage_id order by link.position)
        from nuet_private.path_version_stages link where link.path_version_id = p.live_version_id),'[]'))
      order by s.ordering,p.created_at) from nuet_private.paths p join nuet_private.subjects s on s.id = p.subject_id
      left join nuet_private.path_versions lv on lv.id = p.live_version_id),'[]'),
    'stages', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('version',to_jsonb(v),
      'question_ids',coalesce((select jsonb_agg(i.question_id order by i.position)
        from nuet_private.stage_version_items i where i.stage_version_id = v.id),'[]')) order by s.created_at,s.id)
      from nuet_private.stages s join nuet_private.stage_versions v on v.id = coalesce(s.draft_version_id,s.live_version_id)
      where s.path_id = admin_stage_list.path_id),'[]')
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.fixed_path_manifest(path nuet_private.paths, ordered uuid[]) returns jsonb
language plpgsql set search_path = '' as $$
declare
  row_data record;
  stages jsonb := '[]';
  previous uuid;
  findings text[] := '{}';
begin
  for row_data in
    select requested.id, requested.position, s.change_revision, v.id as version_id, v.title, v.threshold_bp, v.access_tier,
      coalesce((select jsonb_agg(jsonb_build_object('question',i.question_id,'revision',i.question_revision_id,
        'status',q.status,'currentRevision',q.live_revision_id) order by i.position)
        from nuet_private.stage_version_items i join nuet_private.questions q on q.id = i.question_id
        where i.stage_version_id = v.id),'[]') as items
    from unnest(ordered) with ordinality as requested(id,position)
    left join nuet_private.stages s on s.id = requested.id and s.path_id = path.id
    left join nuet_private.stage_versions v on v.id = coalesce(s.draft_version_id,s.live_version_id)
    order by requested.position
  loop
    if row_data.version_id is null or row_data.items = '[]'::jsonb
      or exists (select 1 from jsonb_array_elements(row_data.items) item where item->>'status' <> 'published')
    then findings := array_append(findings, 'INVALID_STAGE:' || row_data.id::text); end if;
    stages := stages || jsonb_build_array(jsonb_build_object('stage_id',row_data.id,'stage_version_id',row_data.version_id,
      'revision',row_data.change_revision,'title',row_data.title,'threshold_bp',row_data.threshold_bp,'access_tier',row_data.access_tier,
      'position',row_data.position-1,'required_stage_id',previous,'items',row_data.items));
    previous := row_data.id;
  end loop;
  return jsonb_build_object('path_id',path.id,'revision',path.change_revision,'title',path.title,
    'current_path_version_id',path.live_version_id,'stages',stages,'findings',findings,
    'removed_stage_ids', coalesce((select jsonb_agg(link.stage_id order by link.position)
      from nuet_private.path_version_stages link where link.path_version_id = path.live_version_id
        and not (link.stage_id = any(ordered))),'[]'));
end
$$;

create function nuet_api.admin_review_path(path_id uuid, ordered_stage_ids uuid[], expected_revision bigint, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  path nuet_private.paths%rowtype;
  manifest jsonb;
  review nuet_private.publication_reviews%rowtype;
begin
  actor := nuet_private.content_actor(false,true);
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

create function nuet_api.admin_publish_path(review_id uuid, manifest_hash text, expected_revision bigint, request_id uuid)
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
  actor := nuet_private.content_actor(true,true);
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
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED',request_id); end if;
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

grant execute on function nuet_private.lock_path(uuid),nuet_private.fixed_path_manifest(nuet_private.paths,uuid[]) to nuet_content_owner;
alter function nuet_api.admin_save_path(uuid,text,bigint,uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_save_stage(uuid,text,text,integer,text,uuid[],bigint,uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_stage_list(uuid) owner to nuet_content_owner;
alter function nuet_api.admin_review_path(uuid,uuid[],bigint,text) owner to nuet_content_owner;
alter function nuet_api.admin_publish_path(uuid,text,bigint,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_save_path(uuid,text,bigint,uuid,uuid),
  nuet_api.admin_save_stage(uuid,text,text,integer,text,uuid[],bigint,uuid,uuid),nuet_api.admin_stage_list(uuid),
  nuet_api.admin_review_path(uuid,uuid[],bigint,text),nuet_api.admin_publish_path(uuid,text,bigint,uuid)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_save_path(uuid,text,bigint,uuid,uuid),
  nuet_api.admin_save_stage(uuid,text,text,integer,text,uuid[],bigint,uuid,uuid),nuet_api.admin_stage_list(uuid),
  nuet_api.admin_review_path(uuid,uuid[],bigint,text),nuet_api.admin_publish_path(uuid,text,bigint,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
