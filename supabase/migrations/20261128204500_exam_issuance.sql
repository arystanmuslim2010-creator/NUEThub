begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_private.start_exam(paper_id uuid, requested_subject uuid, requested_topics uuid[], level text,
  item_count integer, duration integer, request_id uuid, is_custom boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor uuid;
  scope text:=case when is_custom then 'custom_mock' else 'mock' end;
  payload jsonb:=jsonb_build_array(paper_id,requested_subject,requested_topics,level,item_count,duration);
  prior jsonb;
  attempt nuet_private.mock_attempts%rowtype;
  plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  version nuet_private.mock_versions%rowtype;
  paper nuet_private.mock_papers%rowtype;
  new_id uuid:=gen_random_uuid();
  started timestamptz;
  lease uuid;
  allotted integer;
  exam_kind text;
  preview boolean:=false;
  repeat_attempt boolean:=false;
  ids uuid[];
  revisions uuid[];
  first_section uuid;
  manifest jsonb;
begin
  actor:=nuet_private.active_actor();
  prior:=nuet_private.request_replay(actor,'start_'||scope,request_id,payload);
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||actor::text,0));
  perform nuet_private.active_actor();
  if prior is not null then
    attempt:=nuet_private.lock_mock((prior->>'attemptId')::uuid,actor);
    return nuet_private.success(jsonb_build_object('exam',nuet_private.exam_snapshot(attempt),
      'access',nuet_private.access_snapshot(actor)),request_id);
  end if;
  attempt:=nuet_private.lock_mock(null,actor);
  if attempt.status in ('active','between') then return nuet_private.failure(
    'ACTIVE_SESSION',request_id,jsonb_build_object('attemptId',attempt.id)); end if;
  started:=clock_timestamp();
  plan:=nuet_private.current_plan(actor,started);
  select * into rule from nuet_private.plan_features f where f.plan_version_id=plan.id and f.feature_code=scope;
  if not found or not rule.enabled then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
  if is_custom then
    if item_count is null or item_count not between 1 and 60 or duration is null or duration not between 300 and 7200
      or (level is not null and level not in ('easy','medium','hard'))
      or (requested_topics is not null and (array_ndims(requested_topics) is distinct from 1
        or cardinality(requested_topics) not between 1 and 60
        or exists(select 1 from unnest(requested_topics) topics(id) where id is null)))
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    exam_kind:='custom';
    allotted:=duration;
    select array_agg(p.id order by p.seed,p.id),array_agg(p.revision order by p.seed,p.id) into ids,revisions
    from (
      select q.id,v.id as revision,hashtextextended(q.id::text||new_id::text,0) as seed
      from nuet_private.questions q join nuet_private.question_versions v on v.id=q.live_revision_id and v.immutable_at is not null
      join nuet_private.subjects s on s.id=v.subject_id and s.active
      join nuet_private.topics t on t.id=v.topic_id and t.status='active'
      where q.owner_kind='bank' and q.status='published'
        and (requested_subject is null or requested_subject=v.subject_id)
        and (requested_topics is null or v.topic_id=any(requested_topics))
        and (level is null or level=v.difficulty)
      order by seed,q.id limit item_count
    ) p;
    if coalesce(cardinality(ids),0)<>item_count then return nuet_private.failure('INSUFFICIENT_POOL',request_id,
      jsonb_build_object('eligible_count',coalesce(cardinality(ids),0))); end if;
    manifest:=jsonb_build_object('algorithm','custom-bank-v1','seed',new_id,'subject_id',requested_subject,
      'topic_ids',requested_topics,'difficulty',level,'question_ids',ids,'revision_ids',revisions,'duration_seconds',duration);
  else
    select * into paper from nuet_private.mock_papers p where p.id=paper_id and p.status='published';
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    select * into version from nuet_private.mock_versions v where v.id=paper.live_version_id and v.immutable_at is not null;
    if not found or exists (
      select 1 from nuet_private.mock_questions m join nuet_private.questions q on q.id=m.question_id
      where m.mock_version_id=version.id and q.status<>'published'
    ) then return nuet_private.failure('NOT_FOUND',request_id); end if;
    preview:=rule.eligibility_scope<>'all_published';
    if preview and not version.preview_enabled then return nuet_private.failure('PLAN_REQUIRED',request_id); end if;
    exam_kind:=paper.kind;
    select sum(s.duration_seconds)+(count(*)-1)*300 into allotted from nuet_private.mock_sections s where s.mock_version_id=version.id;
    repeat_attempt:=exists(select 1 from nuet_private.mock_attempts m join nuet_private.mock_versions v on v.id=m.mock_version_id
      where m.account_id=actor and v.paper_id=paper.id and m.status='completed');
    if allotted is null or allotted not between 1 and 7500 then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  end if;
  perform nuet_private.reserve_quota(scope,array[new_id],new_id);
  if (nuet_private.current_plan(actor,clock_timestamp())).id is distinct from plan.id then
    raise exception using errcode='NX001',message='PLAN_REQUIRED';
  end if;
  started:=clock_timestamp();
  insert into nuet_private.access_leases(account_id,feature,source_type,session_id,plan_version_id,granted_at,expires_at)
  values(actor,scope,'exam',new_id,plan.id,started,started+make_interval(secs=>allotted)) returning id into lease;
  insert into nuet_private.mock_attempts(id,account_id,mock_version_id,kind,format_id,custom_manifest,
    preview,retake,lease_id,started_at)
  values(new_id,actor,version.id,exam_kind,version.format_id,manifest,preview,repeat_attempt,lease,started)
  returning * into attempt;
  if is_custom then
    insert into nuet_private.exam_section_attempts(mock_attempt_id,account_id,position,title,duration_seconds)
      values(new_id,actor,0,'Custom practice test',duration);
    insert into nuet_private.exam_items(section_attempt_id,mock_attempt_id,account_id,position,question_id,question_revision_id,option_order)
    select s.id,new_id,actor,(p.position-1)::integer,p.question_id,p.revision_id,
      (select array_agg((option->>'id')::uuid order by gen_random_uuid()) from jsonb_array_elements(v.option_blocks) as options(option))
    from unnest(ids,revisions) with ordinality p(question_id,revision_id,position)
    join nuet_private.question_versions v on v.id=p.revision_id
    join nuet_private.exam_section_attempts s on s.mock_attempt_id=new_id;
  else
    insert into nuet_private.exam_section_attempts(mock_attempt_id,account_id,source_section_id,position,title,duration_seconds)
    select new_id,actor,s.id,s.position,s.title,s.duration_seconds from nuet_private.mock_sections s where s.mock_version_id=version.id;
    insert into nuet_private.exam_items(section_attempt_id,mock_attempt_id,account_id,position,question_id,question_revision_id,option_order)
    select s.id,new_id,actor,p.position,p.question_id,p.question_revision_id,
      (select array_agg((option->>'id')::uuid order by gen_random_uuid()) from jsonb_array_elements(v.option_blocks) as options(option))
    from nuet_private.mock_questions p join nuet_private.question_versions v on v.id=p.question_revision_id
    join nuet_private.exam_section_attempts s on s.mock_attempt_id=new_id and s.source_section_id=p.mock_section_id
    where p.mock_version_id=version.id;
  end if;
  insert into nuet_private.exam_answers(item_id,account_id)
  select i.id,actor from nuet_private.exam_items i where i.mock_attempt_id=new_id;
  select id into strict first_section from nuet_private.exam_section_attempts s where s.mock_attempt_id=new_id and s.position=0;
  perform nuet_private.open_exam_section(first_section,started);
  perform nuet_private.save_request(actor,'start_'||scope,request_id,payload,jsonb_build_object('attemptId',new_id));
  return nuet_private.success(jsonb_build_object('exam',nuet_private.exam_snapshot(attempt),'access',nuet_private.access_snapshot(actor)),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.start_mock(paper_id uuid,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.start_exam(paper_id,null,null,null,null,null,request_id,false);

create function nuet_api.start_custom_mock(count integer,duration_seconds integer,request_id uuid,subject_id uuid default null,
  topic_ids uuid[] default null,difficulty text default null) returns jsonb
language sql security definer set search_path=''
return nuet_private.start_exam(null,subject_id,topic_ids,difficulty,count,duration_seconds,request_id,true);

create function nuet_api.resume_mock(attempt_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt nuet_private.mock_attempts;
begin
  attempt:=nuet_private.lock_mock(attempt_id,nuet_private.active_actor());
  if attempt.id is null and attempt_id is not null then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(case when attempt.id is null then null else nuet_private.exam_snapshot(attempt) end);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.list_mocks(kind_filter text default null,after_id uuid default null,page_size integer default 24)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; access_snapshot jsonb; entitlement jsonb;
begin
  actor:=nuet_private.active_actor();
  if page_size is null or page_size not between 1 and 100 or
    (kind_filter is not null and kind_filter not in ('full','math','thinking')) then return nuet_private.failure('VALIDATION_ERROR'); end if;
  access_snapshot:=nuet_private.access_snapshot(actor);
  select value into entitlement from jsonb_array_elements(access_snapshot->'features') where value->>'code'='mock';
  return nuet_private.success((
    with rows as materialized (
      select p.id,p.kind,v.title,v.description,v.difficulty,v.preview_enabled,
        case when entitlement->>'enabled'<>'true' or (access_snapshot->>'plan'='free' and not v.preview_enabled)
          then 'premium_required'
          when access_snapshot->>'plan'='free' and (entitlement->>'used')::integer >= (entitlement->>'limit')::integer
          then 'quota_exhausted' end as lock_reason,
        (select coalesce(jsonb_agg(jsonb_build_object('title',s.title,'durationSeconds',s.duration_seconds,
          'count',s.expected_count) order by s.position),'[]') from nuet_private.mock_sections s where s.mock_version_id=v.id) as sections,
        (select jsonb_build_object('attemptId',a.id,'correct',r.correct_count,'total',r.total_count)
          from nuet_private.mock_attempts a join nuet_private.mock_versions old on old.id=a.mock_version_id
          join nuet_private.exam_results r on r.mock_attempt_id=a.id where a.account_id=actor and old.paper_id=p.id
          order by a.finished_at desc,a.id desc limit 1) as latest_score
      from nuet_private.mock_papers p join nuet_private.mock_versions v on v.id=p.live_version_id
      where p.status='published' and v.immutable_at is not null and (kind_filter is null or p.kind=kind_filter)
        and (after_id is null or p.id>after_id) and not exists (
          select 1 from nuet_private.mock_questions m join nuet_private.questions q on q.id=m.question_id
          where m.mock_version_id=v.id and q.status<>'published')
      order by p.id limit page_size+1
    ), shown as (select * from rows order by id limit page_size)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(shown) order by id) from shown),'[]'),
      'next_cursor',case when (select count(*) from rows)>page_size then (select id from shown order by id desc limit 1) end,
      'access',access_snapshot)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

grant execute on function nuet_private.start_exam(uuid,uuid,uuid[],text,integer,integer,uuid,boolean) to nuet_rpc_owner;
alter function nuet_api.start_mock(uuid,uuid) owner to nuet_rpc_owner;
alter function nuet_api.start_custom_mock(integer,integer,uuid,uuid,uuid[],text) owner to nuet_rpc_owner;
alter function nuet_api.resume_mock(uuid) owner to nuet_rpc_owner;
alter function nuet_api.list_mocks(text,uuid,integer) owner to nuet_rpc_owner;
revoke all on function nuet_api.start_mock(uuid,uuid),nuet_api.start_custom_mock(integer,integer,uuid,uuid,uuid[],text),
  nuet_api.resume_mock(uuid),nuet_api.list_mocks(text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function nuet_api.start_mock(uuid,uuid),nuet_api.start_custom_mock(integer,integer,uuid,uuid,uuid[],text),
  nuet_api.resume_mock(uuid),nuet_api.list_mocks(text,uuid,integer) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
