begin;
set local search_path = public, extensions;
select plan(32);

insert into auth.users(id,email,email_confirmed_at) values
  ('aa000000-0000-4000-8000-000000000001','path-qa-staff@example.invalid',now()),
  ('aa000000-0000-4000-8000-000000000002','path-qa-student@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('aa100000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000001','aal2'),
  ('aa100000-0000-4000-8000-000000000002','aa000000-0000-4000-8000-000000000002','aal1');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
values ('aa110000-0000-4000-8000-000000000001','aa100000-0000-4000-8000-000000000001','totp',now(),now());
insert into nuet_private.accounts(id) values ('aa000000-0000-4000-8000-000000000001');
insert into nuet_private.user_roles(account_id,role) values ('aa000000-0000-4000-8000-000000000001','admin');
insert into nuet_private.topics(id,subject_id,code,title)
select 'aa200000-0000-4000-8000-000000000001',id,'sql-hybrid-fixture','Local synthetic hybrid topic'
from nuet_private.subjects where code='math';
select set_config('fixture.math',(select id::text from nuet_private.subjects where code='math'),true) is not null;

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"aa000000-0000-4000-8000-000000000001","session_id":"aa100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.path',(nuet_api.admin_save_path(current_setting('fixture.math')::uuid,'Synthetic fixed path',
  0,gen_random_uuid())#>>'{data,id}'),true) is not null;
select is(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Invalid','',0,'free','{}',0,gen_random_uuid())
  #>>'{error,code}','VALIDATION_ERROR','zero threshold cannot be saved');
select is(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Invalid','',10001,'free','{}',0,gen_random_uuid())
  #>>'{error,code}','VALIDATION_ERROR','threshold above 10000 bps cannot be saved');
select set_config('fixture.stage_1',(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 60','',6000,
  'free','{}',0,gen_random_uuid())#>>'{data,id}'),true) is not null;
select set_config('fixture.stage_2',(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 85','',8500,
  'free','{}',0,gen_random_uuid())#>>'{data,id}'),true) is not null;
select set_config('fixture.stage_3',(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 100','',10000,
  'free','{}',0,gen_random_uuid())#>>'{data,id}'),true) is not null;
select is(nuet_api.admin_review_path(current_setting('fixture.path')::uuid,array[current_setting('fixture.stage_1')::uuid],
  4,'Review empty stage')#>>'{data,review_id}',null,'empty stage cannot generate an approval');
reset role;

-- Isolate the adaptive fixture from other locally published Math topics.
update nuet_private.topics set status='archived'
where subject_id=current_setting('fixture.math')::uuid and id<>'aa200000-0000-4000-8000-000000000001';

create temporary table hybrid_fixture(ordinal integer, stage_index integer, qid uuid, vid uuid, tier text) on commit drop;
insert into hybrid_fixture
  select n,case when n<=5 then 1 when n<=25 then 2 when n<=27 then 3 else 0 end,
    gen_random_uuid(),gen_random_uuid(),case when n=30 then 'premium' else 'free' end
  from generate_series(1,30) n;
insert into nuet_private.questions(id,owner_kind,stage_id)
select qid,case when stage_index=0 then 'bank' else 'stage' end,
  case when stage_index>0 then current_setting('fixture.stage_'||stage_index)::uuid end from hybrid_fixture;
insert into nuet_private.question_versions(id,question_id,version_no,semantic_epoch,subject_id,topic_id,difficulty,
  prompt_blocks,option_blocks,explanation_blocks,source,license,rights_confirmed,access_tier,created_by)
select vid,qid,1,1,current_setting('fixture.math')::uuid,'aa200000-0000-4000-8000-000000000001','easy',
  jsonb_build_array(jsonb_build_object('type','text','data','Synthetic hybrid item '||ordinal)),
  '[{"id":"aa600000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"aa600000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]',
  '[{"type":"text","data":"Local fixture explanation"}]',
  'SQL fixture','Synthetic',true,tier,'aa000000-0000-4000-8000-000000000001'
from hybrid_fixture;
insert into nuet_private.question_keys(revision_id,correct_option_id)
select vid,'aa600000-0000-4000-8000-000000000001' from hybrid_fixture;
update nuet_private.question_versions v set immutable_at=clock_timestamp() from hybrid_fixture f where v.id=f.vid;
update nuet_private.questions q set live_revision_id=f.vid,status='published' from hybrid_fixture f where q.id=f.qid;
select set_config('fixture.stage_items_'||stage_index,array_agg(qid order by ordinal)::text,true) is not null
from hybrid_fixture where stage_index>0 group by stage_index;
select set_config('fixture.bank_question',(select qid::text from hybrid_fixture where ordinal=28),true) is not null;

set local role authenticated;
select is(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 60','',6000,'free',
  array[current_setting('fixture.bank_question')::uuid],1,gen_random_uuid(),current_setting('fixture.stage_1')::uuid)
  #>>'{error,code}','VALIDATION_ERROR','bank content cannot be pinned in a fixed stage');
select is(nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 60','',6000,'free',
  current_setting('fixture.stage_items_1')::uuid[],1,gen_random_uuid(),current_setting('fixture.stage_1')::uuid)#>>'{data,items}',
  '5','stage saves its five exact owned revisions');
select set_config('fixture.saved_stage_2',nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 85','',8500,'free',
  current_setting('fixture.stage_items_2')::uuid[],1,gen_random_uuid(),current_setting('fixture.stage_2')::uuid)::text,true) is not null;
select set_config('fixture.saved_stage_3',nuet_api.admin_save_stage(current_setting('fixture.path')::uuid,'Stage 100','',10000,'free',
  current_setting('fixture.stage_items_3')::uuid[],1,gen_random_uuid(),current_setting('fixture.stage_3')::uuid)::text,true) is not null;
select set_config('fixture.path_order',array[current_setting('fixture.stage_1')::uuid,current_setting('fixture.stage_2')::uuid,
  current_setting('fixture.stage_3')::uuid]::text,true) is not null;
select set_config('fixture.path_review',(nuet_api.admin_review_path(current_setting('fixture.path')::uuid,
  current_setting('fixture.path_order')::uuid[],7,'Reviewed order for local fixture')->'data')::text,true) is not null;
select is(current_setting('fixture.path_review')::jsonb#>'{manifest,findings}','[]'::jsonb,'valid ordered path is reviewable');
select set_config('fixture.path_first',(nuet_api.admin_publish_path((current_setting('fixture.path_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.path_review')::jsonb->>'manifest_hash',7,gen_random_uuid())->'data')::text,true) is not null;
select is(current_setting('fixture.path_first')::jsonb->>'revision','8','publishing advances path revision once');

reset role;
create function pg_temp.start_fixed(stage uuid) returns jsonb language sql set search_path='' as $$
  select nuet_api.start_practice('fixed',gen_random_uuid(),stage_id=>stage)#>'{data,session}'
$$;
create function pg_temp.grade_fixed(session jsonb, correct_target integer) returns integer language plpgsql set search_path='' as $$
declare item jsonb; reply jsonb; n integer := 0;
begin
  for item in select value from jsonb_array_elements(session->'items') loop
    reply := nuet_api.check_practice_answer((session->>'sessionId')::uuid,(item->>'itemId')::uuid,
      (item#>>'{question,revisionId}')::uuid,case when n<correct_target then 'aa600000-0000-4000-8000-000000000001'::uuid
      else 'aa600000-0000-4000-8000-000000000002'::uuid end,(item->>'itemRevision')::bigint,gen_random_uuid());
    if reply->>'ok'<>'true' then raise exception 'Fixed fixture check failed: %',reply#>>'{error,code}'; end if;
    n := n+1;
  end loop;
  return n;
end
$$;
grant execute on function pg_temp.start_fixed(uuid),pg_temp.grade_fixed(jsonb,integer) to authenticated;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"aa000000-0000-4000-8000-000000000002","session_id":"aa100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as actor_bootstrapped;
select is(nuet_api.start_practice('fixed',gen_random_uuid(),stage_id=>current_setting('fixture.stage_2')::uuid)
  #>>'{error,code}','PREREQUISITE_REQUIRED','guessed future stage is denied server-side');
select set_config('fixture.fixed',(pg_temp.start_fixed(current_setting('fixture.stage_1')::uuid))::text,true) is not null;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,true,1,gen_random_uuid())
  #>>'{error,code}','CONFIRM_UNANSWERED','fixed stages require every answer checked');
select pg_temp.grade_fixed(current_setting('fixture.fixed')::jsonb,2) as graded;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,false,1,gen_random_uuid())
  #>>'{data,score,stagePassed}','false','2/5 misses the 60 percent boundary');
select set_config('fixture.fixed',pg_temp.start_fixed(current_setting('fixture.stage_1')::uuid)::text,true) is not null;
select pg_temp.grade_fixed(current_setting('fixture.fixed')::jsonb,3) as graded;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,false,1,gen_random_uuid())
  #>>'{data,score,stagePassed}','true','3/5 passes exactly at 60 percent');
select set_config('fixture.fixed',pg_temp.start_fixed(current_setting('fixture.stage_2')::uuid)::text,true) is not null;
select pg_temp.grade_fixed(current_setting('fixture.fixed')::jsonb,17) as graded;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,false,1,gen_random_uuid())
  #>>'{data,score,stagePassed}','true','17/20 passes exactly at 85 percent');
select set_config('fixture.fixed',pg_temp.start_fixed(current_setting('fixture.stage_3')::uuid)::text,true) is not null;
select pg_temp.grade_fixed(current_setting('fixture.fixed')::jsonb,1) as graded;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,false,1,gen_random_uuid())
  #>>'{data,score,stagePassed}','false','1/2 does not pass a 100 percent stage');
select set_config('fixture.fixed',pg_temp.start_fixed(current_setting('fixture.stage_3')::uuid)::text,true) is not null;
select pg_temp.grade_fixed(current_setting('fixture.fixed')::jsonb,2) as graded;
select is(nuet_api.finish_practice((current_setting('fixture.fixed')::jsonb->>'sessionId')::uuid,false,1,gen_random_uuid())
  #>>'{data,score,stagePassed}','true','2/2 passes a 100 percent stage');
select is(nuet_api.get_path(current_setting('fixture.math')::uuid)#>>'{data,daily,completed}','27','daily goal deduplicates logical questions');
select is((select feature->>'used' from jsonb_array_elements(nuet_api.get_access()#>'{data,features}') feature
    where feature->>'code'='bank'), '0','fixed questions consume no bank quota');

select is(nuet_api.set_adaptive(true,gen_random_uuid(),1)->>'ok','true','adaptive preference uses revisioned settings');
select is(nuet_api.start_practice('adaptive',gen_random_uuid(),subject_id=>current_setting('fixture.math')::uuid)
  #>>'{error,details,eligible_count}','2','adaptive pool excludes stage questions and premium Bank');
select set_config('fixture.adaptive',(nuet_api.start_practice('adaptive','aa700000-0000-4000-8000-000000000001',
  subject_id=>current_setting('fixture.math')::uuid,accept_smaller_count=>2)#>'{data,session}')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.adaptive')::jsonb->'items'),2,'explicit smaller count issues exactly two items');
select is(nuet_api.start_practice('adaptive','aa700000-0000-4000-8000-000000000001',subject_id=>current_setting('fixture.math')::uuid,
  accept_smaller_count=>2)#>>'{data,session,sessionId}',current_setting('fixture.adaptive')::jsonb->>'sessionId','adaptive retry preserves pin and seed');
select is((select feature->>'used' from jsonb_array_elements(nuet_api.get_access()#>'{data,features}') feature
    where feature->>'code'='bank'), '2','adaptive and bank use the same disclosure counter');
select is(nuet_api.set_adaptive(false,gen_random_uuid(),2)->>'ok','true','switching back persists during active session');
select is(nuet_api.resume_practice()#>>'{data,mode}','adaptive','in-flight session mode remains adaptive');
select is(nuet_api.get_path(current_setting('fixture.math')::uuid)#>>'{data,adaptive}','false','fixed view restored on reload');
reset role;
select is((select count(*) from nuet_private.stage_progress where account_id='aa000000-0000-4000-8000-000000000002'),
  3::bigint,'three logical stage completions remain after retries and toggle');

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"aa000000-0000-4000-8000-000000000001","session_id":"aa100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.path_review',(nuet_api.admin_review_path(current_setting('fixture.path')::uuid,
  array[current_setting('fixture.stage_3')::uuid,current_setting('fixture.stage_1')::uuid],8,'Reviewed reorder and archive')->'data')::text,
  true) is not null;
select is(current_setting('fixture.path_review')::jsonb#>>'{manifest,removed_stage_ids,0}',current_setting('fixture.stage_2'),
  'reorder review names the stage that leaves the current path');
select is(nuet_api.admin_publish_path((current_setting('fixture.path_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.path_review')::jsonb->>'manifest_hash',8,gen_random_uuid())#>>'{data,revision}',
  '9','reordering publishes another immutable path');
select set_config('fixture.path_review',(nuet_api.admin_review_path(current_setting('fixture.path')::uuid,
  current_setting('fixture.path_order')::uuid[],9,'Reviewed stage restoration')->'data')::text,true) is not null;
select is(nuet_api.admin_publish_path((current_setting('fixture.path_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.path_review')::jsonb->>'manifest_hash',9,gen_random_uuid())#>>'{data,revision}',
  '10','restoring a stage publishes a reviewed path version');
select is(nuet_api.admin_stage_list(current_setting('fixture.path')::uuid)#>>'{data,paths,0,published_order,1}',
  current_setting('fixture.stage_2'),'restored stage has its original logical identity');
reset role;
select is((select count(*) from nuet_private.stage_progress where account_id='aa000000-0000-4000-8000-000000000002'),
  3::bigint,'removing a stage from current ordering preserves past completion');
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"aa000000-0000-4000-8000-000000000002","session_id":"aa100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_path(current_setting('fixture.math')::uuid)#>>'{data,stages,1,stage_id}',current_setting('fixture.stage_2'),
  'get_path resolves the restored stage in the new order');
select ok(nuet_api.get_path(current_setting('fixture.math')::uuid)#>>'{data,stages,1,completed_at}' is not null,
  'the same learner sees prior completion after restoration');
reset role;
select * from finish();
rollback;
