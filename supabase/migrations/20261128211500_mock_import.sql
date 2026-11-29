begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.mock_import_batches (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references nuet_private.accounts(id) on delete restrict,
  paper_id uuid not null references nuet_private.mock_papers(id) on delete restrict,
  expected_revision bigint not null check(expected_revision>=1),
  spec jsonb not null,
  manifest jsonb not null,
  manifest_hash text not null check(manifest_hash ~ '^[a-f0-9]{64}$'),
  staging_request_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  committed_receipt jsonb,
  unique(actor_id,staging_request_id)
);
create index mock_import_actor_time_idx on nuet_private.mock_import_batches(actor_id,created_at);
alter table nuet_private.mock_import_batches enable row level security;
create policy content_own_mock_import on nuet_private.mock_import_batches to nuet_content_owner
  using(actor_id=(select auth.uid()) and (select nuet_private.has_content_role()))
  with check(actor_id=(select auth.uid()) and (select nuet_private.has_content_role()));
grant select,insert on nuet_private.mock_import_batches to nuet_content_owner;
grant update(committed_receipt) on nuet_private.mock_import_batches to nuet_content_owner;

create function nuet_private.inspect_mock_import(paper nuet_private.mock_papers,definition jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  candidate nuet_private.mock_versions%rowtype;
  section nuet_private.exam_format_sections%rowtype;
  index_value integer:=0;
  incoming jsonb;
  content jsonb;
  section_manifest jsonb:='[]';
  findings text[];
  valid boolean:=true;
begin
  select * into candidate from nuet_private.mock_versions v where v.id=coalesce(paper.draft_version_id,paper.live_version_id);
  if not found or paper.status='archived' or jsonb_typeof(definition) is distinct from 'object'
    or definition-array['format_id','title','description','difficulty','access_tier','preview_enabled','sections']<>'{}'::jsonb
    or not (definition?&array['format_id','title','description','difficulty','access_tier','preview_enabled','sections'])
    or (definition->>'format_id')::uuid is distinct from candidate.format_id
    or jsonb_typeof(definition->'title') is distinct from 'string' or length(btrim(definition->>'title')) not between 1 and 140
    or jsonb_typeof(definition->'description') is distinct from 'string' or length(definition->>'description')>1000
    or jsonb_typeof(definition->'difficulty') is distinct from 'string' or definition->>'difficulty' not in ('easy','medium','hard')
    or jsonb_typeof(definition->'access_tier') is distinct from 'string' or definition->>'access_tier' not in ('free','premium')
    or jsonb_typeof(definition->'preview_enabled') is distinct from 'boolean'
    or jsonb_typeof(definition->'sections') is distinct from 'array'
  then raise exception using errcode='NX001',message='VALIDATION_ERROR'; end if;
  if jsonb_array_length(definition->'sections')<>(case when paper.kind='full' then 2 else 1 end) then
    raise exception using errcode='NX001',message='VALIDATION_ERROR';
  end if;
  for section in select f.* from nuet_private.exam_format_sections f where f.format_id=candidate.format_id
    and (paper.kind='full' or (paper.kind='math' and f.code='math') or (paper.kind='thinking' and f.code='ctps'))
    order by f.position
  loop
    incoming:=definition->'sections'->index_value;
    findings:='{}';
    content:=null;
    if jsonb_typeof(incoming) is distinct from 'object'
      or incoming-array['code','duration_seconds','rows']<>'{}'::jsonb
      or incoming->>'code' is distinct from section.code
      or incoming->'duration_seconds' is distinct from to_jsonb(section.duration_seconds)
    then findings:=array_append(findings,'SECTION_FORMAT_MISMATCH'); end if;
    if jsonb_typeof(incoming->'rows') is distinct from 'array' then
      findings:=array_append(findings,'INVALID_ROWS');
    else
      if jsonb_array_length(incoming->'rows')<>section.required_count then findings:=array_append(findings,'WRONG_SECTION_COUNT'); end if;
      if jsonb_array_length(incoming->'rows')<=60 then
        content:=nuet_private.inspect_question_import('mock',null,paper.id,section.code,incoming->'rows');
      end if;
    end if;
    valid:=valid and cardinality(findings)=0 and coalesce((content->>'valid')::boolean,false);
    section_manifest:=section_manifest||jsonb_build_array(jsonb_build_object('code',section.code,'expected_count',section.required_count,
      'duration_seconds',section.duration_seconds,'findings',findings,'rows',coalesce(content->'rows','[]'::jsonb)));
    index_value:=index_value+1;
  end loop;
  return jsonb_build_object('valid',valid,'sections',section_manifest);
exception when invalid_text_representation then raise exception using errcode='NX001',message='VALIDATION_ERROR';
end
$$;

create function nuet_api.admin_stage_mock_import(paper_id uuid,definition jsonb,expected_revision bigint,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  paper nuet_private.mock_papers%rowtype;
  submission nuet_private.mock_import_batches%rowtype;
  payload jsonb:=jsonb_build_array(paper_id,definition,expected_revision);
  manifest jsonb;
  reply jsonb;
begin
  actor:=nuet_private.content_actor(true);
  if paper_id is null or expected_revision is null or definition is null or octet_length(definition::text)>10485760
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,'mock_import_stage',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:mock-import-rate:'||actor::text,0));
  if (select count(*) from nuet_private.mock_import_batches b where b.actor_id=actor
    and b.created_at>clock_timestamp()-interval '1 hour')>=12 then return nuet_private.failure('TOO_MANY_REQUESTS',request_id); end if;
  select * into paper from nuet_private.mock_papers p where p.id=paper_id for share;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if paper.change_revision<>expected_revision then return nuet_private.failure('REVISION_CONFLICT',request_id,
    jsonb_build_object('revision',paper.change_revision)); end if;
  manifest:=nuet_private.inspect_mock_import(paper,definition);
  insert into nuet_private.mock_import_batches(actor_id,paper_id,expected_revision,spec,manifest,manifest_hash,staging_request_id)
  values(actor,paper.id,expected_revision,definition,manifest,
    encode(sha256(convert_to(jsonb_build_array(actor,payload,manifest)::text,'UTF8')),'hex'),request_id)
  returning * into submission;
  reply:=manifest||jsonb_build_object('id',submission.id,'hash',submission.manifest_hash);
  perform nuet_private.save_request(actor,'mock_import_stage',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.admin_commit_mock_import(batch_id uuid,manifest_hash text,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  submission nuet_private.mock_import_batches%rowtype;
  paper nuet_private.mock_papers%rowtype;
  section jsonb;
  question jsonb;
  items jsonb;
  all_sections jsonb:='{}';
  draft_result jsonb;
  updated_paper jsonb;
  payload jsonb:=jsonb_build_array(batch_id,manifest_hash);
  reply jsonb;
begin
  actor:=nuet_private.content_actor(true);
  reply:=nuet_private.request_replay(actor,'mock_import_commit',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into submission from nuet_private.mock_import_batches b where b.id=batch_id and b.actor_id=actor for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if submission.manifest_hash is distinct from manifest_hash then return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  if submission.committed_receipt is not null then
    perform nuet_private.save_request(actor,'mock_import_commit',request_id,payload,submission.committed_receipt);
    return nuet_private.success(submission.committed_receipt,request_id);
  end if;
  if submission.manifest->>'valid'<>'true' then return nuet_private.failure('VALIDATION_ERROR',request_id,submission.manifest); end if;
  select * into strict paper from nuet_private.mock_papers p where p.id=submission.paper_id for update;
  if paper.change_revision<>submission.expected_revision then return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  for section in select value from jsonb_array_elements(submission.spec->'sections') order by value->>'code' loop
    perform nuet_private.lock_question_scope('mock',null,paper.id,section->>'code');
  end loop;
  if nuet_private.inspect_mock_import(paper,submission.spec)<>submission.manifest then
    return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  for section in select value from jsonb_array_elements(submission.spec->'sections') loop
    items:='[]';
    for question in select value from jsonb_array_elements(section->'rows') loop
      draft_result:=nuet_private.write_question_draft(null,'mock',null,paper.id,section->>'code',question->'draft',0,gen_random_uuid());
      items:=items||jsonb_build_array(draft_result->'id');
    end loop;
    all_sections:=all_sections||jsonb_build_object(section->>'code',items);
  end loop;
  updated_paper:=nuet_api.admin_save_mock(paper.kind,submission.spec->>'title',submission.spec->>'description',submission.spec->>'difficulty',
    submission.spec->>'access_tier',(submission.spec->>'preview_enabled')::boolean,(submission.spec->>'format_id')::uuid,
    all_sections,paper.change_revision,gen_random_uuid(),paper.id);
  if updated_paper->>'ok'<>'true' then raise exception using errcode='NX001',message=updated_paper#>>'{error,code}'; end if;
  reply:=(updated_paper->'data')||jsonb_build_object('batch_id',submission.id);
  update nuet_private.mock_import_batches b set committed_receipt=reply where b.id=submission.id;
  perform nuet_private.content_audit(actor,'mock.import','mock',paper.id,request_id,
    jsonb_build_object('batch_id',submission.id,'revision',reply->'revision','manifest_hash',manifest_hash));
  perform nuet_private.save_request(actor,'mock_import_commit',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation or invalid_text_representation or unique_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

grant execute on function nuet_private.inspect_mock_import(nuet_private.mock_papers,jsonb) to nuet_content_owner;
alter function nuet_api.admin_stage_mock_import(uuid,jsonb,bigint,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_commit_mock_import(uuid,text,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_stage_mock_import(uuid,jsonb,bigint,uuid),
  nuet_api.admin_commit_mock_import(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_stage_mock_import(uuid,jsonb,bigint,uuid),
  nuet_api.admin_commit_mock_import(uuid,text,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
