begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.mock_versions (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references nuet_private.mock_papers(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  format_id uuid not null references nuet_private.exam_formats(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 140),
  description text not null check (length(description) <= 1000),
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  access_tier text not null check (access_tier in ('free','premium')),
  preview_enabled boolean not null default false,
  manifest_digest bytea check (manifest_digest is null or octet_length(manifest_digest) = 32),
  created_by uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  immutable_at timestamptz,
  unique (paper_id,id),
  unique (paper_id,version_no),
  check ((manifest_digest is null) = (immutable_at is null))
);
create table nuet_private.mock_sections (
  id uuid primary key default gen_random_uuid(),
  mock_version_id uuid not null references nuet_private.mock_versions(id) on delete restrict,
  format_section_id uuid not null references nuet_private.exam_format_sections(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 140),
  position integer not null check (position between 0 and 1),
  duration_seconds integer not null check (duration_seconds between 1 and 7200),
  expected_count integer not null check (expected_count between 1 and 60),
  unique (mock_version_id,id),
  unique (mock_version_id,position),
  unique (mock_version_id,format_section_id)
);
create table nuet_private.mock_questions (
  mock_version_id uuid not null,
  mock_section_id uuid not null,
  position integer not null check (position between 0 and 59),
  question_id uuid not null,
  question_revision_id uuid not null,
  primary key (mock_section_id,position),
  unique (mock_version_id,question_id),
  foreign key (mock_version_id,mock_section_id) references nuet_private.mock_sections(mock_version_id,id) on delete restrict,
  foreign key (question_id,question_revision_id) references nuet_private.question_versions(question_id,id) on delete restrict
);
alter table nuet_private.mock_papers
  add column live_version_id uuid,
  add column draft_version_id uuid,
  add foreign key (id,live_version_id) references nuet_private.mock_versions(paper_id,id) on delete restrict,
  add foreign key (id,draft_version_id) references nuet_private.mock_versions(paper_id,id) on delete restrict,
  add check (status <> 'published' or live_version_id is not null);

create function nuet_private.guard_mock_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Mock versions are append-only' using errcode='23514'; end if;
  if tg_op = 'INSERT' then
    if new.immutable_at is not null then raise exception 'Mock versions start as drafts' using errcode='23514'; end if;
    return new;
  end if;
  if old.immutable_at is not null or new.immutable_at is null or new.manifest_digest is null
    or to_jsonb(old)-array['immutable_at','manifest_digest'] is distinct from to_jsonb(new)-array['immutable_at','manifest_digest']
  then raise exception 'Mock versions are append-only' using errcode='23514'; end if;
  if exists (select 1 from nuet_private.mock_sections section where section.mock_version_id=new.id
    and section.expected_count <> (select count(*) from nuet_private.mock_questions q where q.mock_section_id=section.id))
    or exists (select 1 from nuet_private.mock_questions q join nuet_private.question_versions v on v.id=q.question_revision_id
      where q.mock_version_id=new.id and v.immutable_at is null)
    or not exists (select 1 from nuet_private.mock_sections where mock_version_id=new.id)
  then raise exception 'Published mocks require complete sections and immutable questions' using errcode='23514'; end if;
  new.immutable_at:=clock_timestamp();
  return new;
end
$$;

create function nuet_private.guard_mock_pin() returns trigger
language plpgsql set search_path = '' as $$
declare version nuet_private.mock_versions%rowtype;
begin
  if tg_op <> 'INSERT' then raise exception 'Mock section and question pins are append-only' using errcode='23514'; end if;
  select * into version from nuet_private.mock_versions where id=new.mock_version_id for update;
  if not found or version.immutable_at is not null then
    raise exception 'Mock pin requires the correct draft version' using errcode='23514';
  end if;
  if tg_table_name='mock_sections' then
    if not exists (select 1 from nuet_private.exam_format_sections f
      where f.id=new.format_section_id and f.format_id=version.format_id
        and f.required_count=new.expected_count and f.duration_seconds=new.duration_seconds)
    then raise exception 'Mock section differs from its examination format' using errcode='23514'; end if;
  elsif not exists (
    select 1 from nuet_private.mock_sections s join nuet_private.exam_format_sections f on f.id=s.format_section_id
    join nuet_private.questions q on q.id=new.question_id and q.owner_kind='mock' and q.mock_paper_id=version.paper_id
      and q.mock_section_code=f.code
    join nuet_private.question_versions v on v.id=new.question_revision_id and v.question_id=q.id
    join nuet_private.subjects sub on sub.id=v.subject_id and sub.exam_section_code=f.code
    where s.id=new.mock_section_id and s.mock_version_id=version.id and new.position < s.expected_count
  ) then raise exception 'Mock question scope and section must match' using errcode='23514'; end if;
  return new;
end
$$;
create trigger mock_version_immutable before insert or update or delete on nuet_private.mock_versions
  for each row execute function nuet_private.guard_mock_version();
create trigger mock_section_pin before insert or update or delete on nuet_private.mock_sections
  for each row execute function nuet_private.guard_mock_pin();
create trigger mock_question_pin before insert or update or delete on nuet_private.mock_questions
  for each row execute function nuet_private.guard_mock_pin();

do $$
declare table_name text;
begin
  foreach table_name in array array['mock_versions','mock_sections','mock_questions'] loop
    execute format('alter table nuet_private.%I enable row level security', table_name);
    execute format('create policy content_staff on nuet_private.%I to nuet_content_owner
      using ((select nuet_private.has_content_role())) with check ((select nuet_private.has_content_role()))', table_name);
    execute format('grant select, insert on nuet_private.%I to nuet_content_owner',table_name);
  end loop;
end
$$;
grant insert on nuet_private.mock_papers to nuet_content_owner;
grant update(status,change_revision,updated_at,draft_version_id,live_version_id) on nuet_private.mock_papers to nuet_content_owner;
grant update(immutable_at,manifest_digest) on nuet_private.mock_versions to nuet_content_owner;

create function nuet_api.admin_save_mock(kind text,title text,description text,difficulty text,access_tier text,
  preview_enabled boolean,format_id uuid,sections jsonb,expected_revision bigint,request_id uuid,paper_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  paper nuet_private.mock_papers%rowtype;
  version_id uuid;
  section_id uuid;
  sections_seen integer := 0;
  payload jsonb := jsonb_build_array(kind,title,description,difficulty,access_tier,preview_enabled,format_id,sections,expected_revision,paper_id);
  reply jsonb;
  format_section nuet_private.exam_format_sections%rowtype;
  assigned jsonb;
  inserted_items integer;
begin
  actor:=nuet_private.content_actor(true);
  if kind is null or kind not in ('full','math','thinking') or title is null or length(btrim(title)) not between 1 and 140
    or description is null or length(description)>1000 or difficulty is null or difficulty not in ('easy','medium','hard')
    or access_tier is null or access_tier not in ('free','premium') or preview_enabled is null
    or format_id is null or not exists (select 1 from nuet_private.exam_formats f where f.id=format_id and f.status='published')
    or jsonb_typeof(sections) is distinct from 'object' or octet_length(sections::text)>15000
    or sections - array['math','ctps'] <> '{}'::jsonb
    or (kind='math' and sections?'ctps') or (kind='thinking' and sections?'math')
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,'mock_save',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  if paper_id is null then
    if expected_revision is distinct from 0 or sections<>'{}'::jsonb then
      return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    insert into nuet_private.mock_papers(kind) values (kind) returning * into paper;
  else
    select * into paper from nuet_private.mock_papers p where p.id=paper_id for update;
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    if paper.change_revision is distinct from expected_revision then return nuet_private.failure(
      'REVISION_CONFLICT',request_id,jsonb_build_object('revision',paper.change_revision)); end if;
    if paper.kind<>kind then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  end if;
  insert into nuet_private.mock_versions(paper_id,version_no,format_id,title,description,difficulty,access_tier,preview_enabled,created_by)
  select paper.id,coalesce(max(v.version_no),0)+1,$7,btrim($2),btrim($3),$4,$5,$6,actor
    from nuet_private.mock_versions v where v.paper_id=paper.id returning id into version_id;
  for format_section in select s.* from nuet_private.exam_format_sections s where s.format_id=admin_save_mock.format_id
    and (kind='full' or (kind='math' and s.code='math') or (kind='thinking' and s.code='ctps')) order by s.position
  loop
    assigned:=coalesce(sections->format_section.code,'[]'::jsonb);
    if jsonb_typeof(assigned)<>'array' or jsonb_array_length(assigned)>format_section.required_count then
      raise exception using errcode='NX001',message='VALIDATION_ERROR'; end if;
    insert into nuet_private.mock_sections(mock_version_id,format_section_id,title,position,duration_seconds,expected_count)
    values (version_id,format_section.id,case format_section.code when 'math' then 'Mathematics' else 'Critical Thinking & Problem Solving' end,
      sections_seen,format_section.duration_seconds,format_section.required_count) returning id into section_id;
    insert into nuet_private.mock_questions(mock_version_id,mock_section_id,position,question_id,question_revision_id)
    select version_id,section_id,(assigned_item.position-1)::integer,q.id,coalesce(q.draft_revision_id,q.live_revision_id)
    from jsonb_array_elements_text(assigned) with ordinality as assigned_item(id,position)
    join nuet_private.questions q on q.id=assigned_item.id::uuid and q.mock_paper_id=paper.id
      and q.owner_kind='mock' and q.mock_section_code=format_section.code and q.status in ('draft','published')
      and coalesce(q.draft_revision_id,q.live_revision_id) is not null;
    get diagnostics inserted_items=row_count;
    if inserted_items<>jsonb_array_length(assigned) then raise exception using errcode='NX001',message='VALIDATION_ERROR'; end if;
    sections_seen:=sections_seen+1;
  end loop;
  if sections_seen<>(case when kind='full' then 2 else 1 end) then raise exception using errcode='NX001',message='VALIDATION_ERROR'; end if;
  update nuet_private.mock_papers set draft_version_id=version_id,
    change_revision=case when paper_id is null then change_revision else change_revision+1 end,
    updated_at=clock_timestamp() where id=paper.id returning * into paper;
  reply:=jsonb_build_object('id',paper.id,'revision',paper.change_revision,'draft_version_id',version_id);
  perform nuet_private.content_audit(actor,'mock.save','mock',paper.id,request_id,
    jsonb_build_object('revision',paper.change_revision,'draft_version_id',version_id));
  perform nuet_private.save_request(actor,'mock_save',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when unique_violation or check_violation or invalid_text_representation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

create function nuet_private.mock_sections_snapshot(pinned uuid) returns jsonb
language sql set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'code',format.code,'title',s.title,'position',s.position,
    'duration_seconds',s.duration_seconds,'expected_count',s.expected_count,'items',
    coalesce((select jsonb_agg(jsonb_build_object('question_id',q.question_id,'revision_id',q.question_revision_id)
      order by q.position) from nuet_private.mock_questions q where q.mock_section_id=s.id),'[]')) order by s.position),'[]')
  from nuet_private.mock_sections s join nuet_private.exam_format_sections format on format.id=s.format_section_id
  where s.mock_version_id=pinned
$$;

create function nuet_api.admin_mock_list(after_id uuid default null,page_size integer default 50) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform nuet_private.content_actor();
  if page_size is null or page_size not between 1 and 100 then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with items as (
      select p.id,p.kind,p.status,p.change_revision,v.title,v.access_tier,v.id as revision_id
      from nuet_private.mock_papers p join nuet_private.mock_versions v on v.id=coalesce(p.draft_version_id,p.live_version_id)
      where after_id is null or p.id>after_id order by p.id limit page_size+1
    ), shown as (select * from items order by id limit page_size)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(shown) order by id) from shown),'[]'),
      'next_cursor',case when (select count(*) from items)>page_size then (select id from shown order by id desc limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_mock_preview(paper_id uuid,version_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare paper nuet_private.mock_papers%rowtype; version nuet_private.mock_versions%rowtype;
begin
  perform nuet_private.content_actor();
  select * into paper from nuet_private.mock_papers p where p.id=paper_id;
  select * into version from nuet_private.mock_versions v
    where v.paper_id=paper.id and v.id=coalesce(version_id,paper.draft_version_id,paper.live_version_id);
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('paper',to_jsonb(paper),'version',to_jsonb(version),
    'sections',nuet_private.mock_sections_snapshot(version.id)));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.mock_publication_manifest(paper nuet_private.mock_papers) returns jsonb
language plpgsql set search_path='' as $$
declare
  version nuet_private.mock_versions%rowtype;
  selected record;
  scope_snapshot jsonb;
  snapshots jsonb := '[]';
  findings text[] := '{}';
begin
  select * into version from nuet_private.mock_versions v where v.id=paper.draft_version_id and v.immutable_at is null;
  if not found then findings:=array_append(findings,'DRAFT_REQUIRED'); end if;
  if exists (select 1 from nuet_private.mock_sections s where s.mock_version_id=version.id and
    s.expected_count<>(select count(*) from nuet_private.mock_questions q where q.mock_section_id=s.id))
  then findings:=array_append(findings,'WRONG_SECTION_COUNT'); end if;
  for selected in select q.*,p.question_revision_id,v.immutable_at as question_frozen
    from nuet_private.mock_questions p join nuet_private.questions q on q.id=p.question_id
    join nuet_private.question_versions v on v.id=p.question_revision_id where p.mock_version_id=version.id
    order by q.id
  loop
    select nuet_private.question_publication_manifest(q,'publish',selected.question_revision_id,true) into scope_snapshot
    from nuet_private.questions q where q.id=selected.id;
    if selected.status not in ('draft','published') or selected.question_revision_id is distinct from
        coalesce(selected.draft_revision_id,selected.live_revision_id)
      or (selected.question_frozen is null and scope_snapshot->'findings'<>'[]'::jsonb)
    then findings:=array_append(findings,'INVALID_QUESTION:'||selected.id::text); end if;
    snapshots:=snapshots||jsonb_build_array(jsonb_build_object('id',selected.id,'revision',selected.change_revision,
      'snapshot_id',selected.question_revision_id,'frozen',selected.question_frozen is not null,'assessment',scope_snapshot));
  end loop;
  return jsonb_build_object('paper_id',paper.id,'revision',paper.change_revision,'current_live_version',paper.live_version_id,
    'version_id',version.id,'format_id',version.format_id,'title',version.title,'access_tier',version.access_tier,
    'preview_enabled',version.preview_enabled,'sections',nuet_private.mock_sections_snapshot(version.id),
    'snapshots',snapshots,'findings',findings);
end
$$;

create function nuet_api.admin_review_mock(paper_id uuid,expected_revision bigint,reason text,operation text default 'publish')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; paper nuet_private.mock_papers%rowtype; review nuet_private.publication_reviews%rowtype; manifest jsonb;
begin
  actor:=nuet_private.content_actor(false,true);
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

create function nuet_api.admin_archive_mock(review_id uuid,manifest_hash text,expected_revision bigint,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid; paper nuet_private.mock_papers%rowtype; review nuet_private.publication_reviews%rowtype;
  applied_at timestamptz; payload jsonb:=jsonb_build_array(review_id,manifest_hash,expected_revision); reply jsonb;
begin
  actor:=nuet_private.content_actor(true,true);
  reply:=nuet_private.request_replay(actor,'mock_archive',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into review from nuet_private.publication_reviews r where r.id=review_id and r.actor_id=actor
    and r.entity_kind='mock' and r.operation='archive' for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into strict paper from nuet_private.mock_papers p where p.id=review.entity_id for update;
  applied_at:=clock_timestamp();
  if review.consumed_at is not null or review.expires_at<=applied_at or paper.change_revision is distinct from expected_revision
    or review.expected_revision is distinct from expected_revision or encode(review.manifest_hash,'hex') is distinct from manifest_hash
    or paper.status<>'published' or paper.live_version_id is distinct from (review.manifest->>'version_id')::uuid
  then return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',paper.change_revision)); end if;
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED',request_id); end if;
  update nuet_private.mock_papers set status='archived',change_revision=change_revision+1,updated_at=applied_at
    where id=paper.id returning * into paper;
  update nuet_private.publication_reviews set consumed_at=applied_at where id=review.id;
  reply:=jsonb_build_object('id',paper.id,'revision',paper.change_revision,'status',paper.status);
  perform nuet_private.content_audit(actor,'mock.archive','mock',paper.id,request_id,
    jsonb_build_object('revision',paper.change_revision,'version_id',paper.live_version_id),review.reason);
  perform nuet_private.save_request(actor,'mock_archive',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.admin_publish_mock(review_id uuid,manifest_hash text,expected_revision bigint,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid; paper nuet_private.mock_papers%rowtype; review nuet_private.publication_reviews%rowtype;
  manifest jsonb; snapshot jsonb; applied_at timestamptz;
  payload jsonb:=jsonb_build_array(review_id,manifest_hash,expected_revision); reply jsonb;
begin
  actor:=nuet_private.content_actor(true,true);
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
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED',request_id); end if;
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

grant execute on function nuet_private.mock_sections_snapshot(uuid),
  nuet_private.mock_publication_manifest(nuet_private.mock_papers) to nuet_content_owner;
alter function nuet_api.admin_save_mock(text,text,text,text,text,boolean,uuid,jsonb,bigint,uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_mock_list(uuid,integer) owner to nuet_content_owner;
alter function nuet_api.admin_mock_preview(uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_review_mock(uuid,bigint,text,text) owner to nuet_content_owner;
alter function nuet_api.admin_publish_mock(uuid,text,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_archive_mock(uuid,text,bigint,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_save_mock(text,text,text,text,text,boolean,uuid,jsonb,bigint,uuid,uuid),
  nuet_api.admin_mock_list(uuid,integer),nuet_api.admin_mock_preview(uuid,uuid),nuet_api.admin_review_mock(uuid,bigint,text,text),
  nuet_api.admin_publish_mock(uuid,text,bigint,uuid),nuet_api.admin_archive_mock(uuid,text,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_save_mock(text,text,text,text,text,boolean,uuid,jsonb,bigint,uuid,uuid),
  nuet_api.admin_mock_list(uuid,integer),nuet_api.admin_mock_preview(uuid,uuid),nuet_api.admin_review_mock(uuid,bigint,text,text),
  nuet_api.admin_publish_mock(uuid,text,bigint,uuid),nuet_api.admin_archive_mock(uuid,text,bigint,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
