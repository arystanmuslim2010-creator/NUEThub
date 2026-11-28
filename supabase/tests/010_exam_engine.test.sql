begin;
set local search_path=public,extensions;
select plan(52);

insert into auth.users(id,email,email_confirmed_at) values
  ('bb000000-0000-4000-8000-000000000001','exam-qa-staff@example.invalid',now()),
  ('bb000000-0000-4000-8000-000000000002','exam-qa-free@example.invalid',now()),
  ('bb000000-0000-4000-8000-000000000003','exam-qa-premium@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('bb100000-0000-4000-8000-000000000001','bb000000-0000-4000-8000-000000000001','aal2'),
  ('bb100000-0000-4000-8000-000000000002','bb000000-0000-4000-8000-000000000002','aal1'),
  ('bb100000-0000-4000-8000-000000000003','bb000000-0000-4000-8000-000000000003','aal1');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
values ('bb110000-0000-4000-8000-000000000001','bb100000-0000-4000-8000-000000000001','totp',now(),now());
insert into nuet_private.accounts(id) values ('bb000000-0000-4000-8000-000000000001');
insert into nuet_private.user_roles(account_id,role) values ('bb000000-0000-4000-8000-000000000001','admin');
select set_config('fixture.exam_format',(select id::text from nuet_private.exam_formats where code='nuet' and version=1),true) is not null;
insert into nuet_private.topics(id,subject_id,code,title)
select 'bb200000-0000-4000-8000-000000000001',id,'sql-exam-fixture','Local synthetic exam topic'
from nuet_private.subjects where code='math';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000001","session_id":"bb100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.paper',nuet_api.admin_save_mock('full','Local 60-item exam','Synthetic fixture','medium','premium',true,
  current_setting('fixture.exam_format')::uuid,'{}',0,gen_random_uuid())#>>'{data,id}',true) is not null;
select is(nuet_api.admin_review_mock(current_setting('fixture.paper')::uuid,1,'Review incomplete mock')
  #>>'{data,manifest,findings,0}','WRONG_SECTION_COUNT','a full mock with missing items cannot publish');
reset role;

create temporary table exam_fixture(n integer,qid uuid,vid uuid,section_code text) on commit drop;
insert into exam_fixture select n,gen_random_uuid(),gen_random_uuid(),
  case when n<=30 then 'math' when n<=60 then 'ctps' else null end from generate_series(1,62) n;
insert into nuet_private.questions(id,owner_kind,mock_paper_id,mock_section_code)
  select qid,case when section_code is null then 'bank' else 'mock' end,
    case when section_code is not null then current_setting('fixture.paper')::uuid end,section_code from exam_fixture;
insert into nuet_private.question_versions(id,question_id,version_no,semantic_epoch,subject_id,topic_id,difficulty,
  prompt_blocks,option_blocks,explanation_blocks,source,license,rights_confirmed,access_tier,created_by)
select f.vid,f.qid,1,1,s.id,case when f.section_code is null then 'bb200000-0000-4000-8000-000000000001'::uuid end,'easy',
  jsonb_build_array(jsonb_build_object('type','text','data',
    case when f.n<=30 then 'Mathematics fixture ' when f.n<=60 then 'Future section fixture ' else 'Bank fixture ' end||f.n)),
  '[{"id":"bb600000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"Choice A"}]},
    {"id":"bb600000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"Choice B"}]}]',
  '[{"type":"text","data":"Local question explanation"}]','SQL fixture','Synthetic',true,'premium','bb000000-0000-4000-8000-000000000001'
from exam_fixture f join nuet_private.subjects s on s.code=case when f.section_code='ctps' then 'ct' else 'math' end;
insert into nuet_private.question_keys(revision_id,correct_option_id)
select vid,'bb600000-0000-4000-8000-000000000001' from exam_fixture;
update nuet_private.question_versions v set immutable_at=clock_timestamp() from exam_fixture f where f.vid=v.id and f.section_code is null;
update nuet_private.questions q set live_revision_id=f.vid,status='published' from exam_fixture f where f.qid=q.id and f.section_code is null;
update nuet_private.questions q set draft_revision_id=f.vid from exam_fixture f where f.qid=q.id and f.section_code is not null;
select set_config('fixture.exam_sections',jsonb_object_agg(section_code,items)::text,true) is not null
from (select section_code,jsonb_agg(qid order by n) as items from exam_fixture where section_code is not null group by section_code) pins;
select set_config('fixture.first_revision',(select vid::text from exam_fixture where n=1),true) is not null;

set local role authenticated;
select is(nuet_api.admin_save_mock('full','Local 60-item exam','Synthetic fixture','medium','premium',true,
  current_setting('fixture.exam_format')::uuid,current_setting('fixture.exam_sections')::jsonb,1,gen_random_uuid(),
  current_setting('fixture.paper')::uuid)#>>'{data,revision}','2','manual builder pins all sixty reserved drafts');
select set_config('fixture.exam_review',(nuet_api.admin_review_mock(current_setting('fixture.paper')::uuid,2,'Review complete local mock')
  ->'data')::text,true) is not null;
select is(current_setting('fixture.exam_review')::jsonb#>'{manifest,findings}','[]'::jsonb,'exact section counts and rights permit review');
select is(nuet_api.admin_publish_mock((current_setting('fixture.exam_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.exam_review')::jsonb->>'manifest_hash',2,gen_random_uuid())#>>'{data,revision}','3',
  'publication freezes all 60 items and advances the paper');

set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000002","session_id":"bb100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as free_bootstrap;
select is(nuet_api.start_custom_mock(1,300,gen_random_uuid())#>>'{error,code}','PLAN_REQUIRED','Free custom mock is denied');
select is(nuet_api.list_mocks()#>>'{data,items,0,sections,0,durationSeconds}','3600','production format provides a 60-minute section');
select set_config('fixture.exam',(nuet_api.start_mock(current_setting('fixture.paper')::uuid,'bb700000-0000-4000-8000-000000000001')
  #>'{data,exam}')::text,true) is not null;
select set_config('fixture.exam_id',current_setting('fixture.exam')::jsonb->>'attemptId',true) is not null;
select set_config('fixture.first_section',current_setting('fixture.exam')::jsonb#>>'{section,id}',true) is not null;
select set_config('fixture.first_item',current_setting('fixture.exam')::jsonb#>>'{section,items,0,itemId}',true) is not null;
select is(jsonb_array_length(current_setting('fixture.exam')::jsonb#>'{section,items}'),30,'first section only is sent');
select ok(current_setting('fixture.exam')!~'Future section fixture|correctOptionId|Local question explanation',
  'no future content, answer key, or explanations in start payload');
select is(nuet_api.start_mock(current_setting('fixture.paper')::uuid,'bb700000-0000-4000-8000-000000000001')
  #>>'{data,exam,attemptId}',current_setting('fixture.exam_id'),'start replay returns the same attempt');
select is(nuet_api.resume_mock(current_setting('fixture.exam_id')::uuid)#>>'{data,section,deadline}',
  current_setting('fixture.exam')::jsonb#>>'{section,deadline}','resume keeps exact server deadline');
select is(nuet_api.get_mock_review(current_setting('fixture.exam_id')::uuid)#>>'{error,code}','NOT_FOUND',
  'answer review locked before completion');
select is(nuet_api.save_exam_answer(current_setting('fixture.exam_id')::uuid,current_setting('fixture.first_section')::uuid,
  current_setting('fixture.first_item')::uuid,'bb600000-0000-4000-8000-000000000001',1,
  'bb700000-0000-4000-8000-000000000002')#>>'{data,itemRevision}','2','answer save returns versioned acknowledgment');
select is(nuet_api.set_exam_flag(current_setting('fixture.exam_id')::uuid,current_setting('fixture.first_section')::uuid,
  current_setting('fixture.first_item')::uuid,true,1,gen_random_uuid())#>>'{error,code}','REVISION_CONFLICT',
  'flag with a stale item revision is denied');
select is(nuet_api.set_exam_flag(current_setting('fixture.exam_id')::uuid,current_setting('fixture.first_section')::uuid,
  current_setting('fixture.first_item')::uuid,true,2,gen_random_uuid())#>>'{data,flagged}','true',
  'flag update preserves acknowledged choice');
select is(nuet_api.submit_exam_section(current_setting('fixture.exam_id')::uuid,current_setting('fixture.first_section')::uuid,
  2,'bb700000-0000-4000-8000-000000000003')#>>'{data,status}','between','first section closes into a bounded break');
select is(nuet_api.get_mock_result(current_setting('fixture.exam_id')::uuid)#>>'{error,code}','NOT_FOUND',
  'no per-section score until whole mock completes');
select is(nuet_api.save_exam_answer(current_setting('fixture.exam_id')::uuid,current_setting('fixture.first_section')::uuid,
  current_setting('fixture.first_item')::uuid,null,3,gen_random_uuid())#>>'{error,code}','SECTION_CLOSED',
  'a submitted section cannot be reopened');
select set_config('fixture.exam_second',(nuet_api.start_next_section(current_setting('fixture.exam_id')::uuid,2,
  'bb700000-0000-4000-8000-000000000004')->'data')::text,true) is not null;
select is(current_setting('fixture.exam_second')::jsonb#>>'{section,position}','1','the remaining section opens');
select is(jsonb_array_length(current_setting('fixture.exam_second')::jsonb#>'{section,items}'),30,
  'second section returns only its thirty questions');
select is(nuet_api.finalize_mock(current_setting('fixture.exam_id')::uuid,false,gen_random_uuid())#>>'{error,code}',
  'CONFIRM_UNANSWERED','early finalization with blanks requires confirmation');
select is(nuet_api.finalize_mock(current_setting('fixture.exam_id')::uuid,true,gen_random_uuid())#>>'{data,status}',
  'completed','confirmed early end closes all pinned items');
select is((nuet_api.get_mock_result(current_setting('fixture.exam_id')::uuid)->'data') - array[
    'attemptId','kind','retake','completedAt','resultRevision','sections'],
  '{"correct":1,"answered":1,"total":60,"skipped":59}'::jsonb,'result counts every pinned item and uses raw grading');
select is(nuet_api.get_mock_review(current_setting('fixture.exam_id')::uuid,filter=>'flagged')
  #>>'{data,items,0,correctOptionId}','bb600000-0000-4000-8000-000000000001',
  'review releases the checked answer and the flag only after completion');
select is(nuet_api.start_mock(current_setting('fixture.paper')::uuid,gen_random_uuid())#>>'{error,code}','QUOTA_EXCEEDED',
  'the same Free account cannot use the lifetime preview twice');
select is(nuet_api.bank_page()#>>'{data,total}','2','reserved mock items never enter Bank');

set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000003","session_id":"bb100000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as premium_bootstrap;
select is(nuet_api.resume_mock(current_setting('fixture.exam_id')::uuid)#>>'{error,code}','NOT_FOUND',
  'another account cannot resume or review the exam');
reset role;
insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
values ('bb000000-0000-4000-8000-000000000003','manual','local-premium-exam-fixture','premium',now(),now()+interval '1 hour');
set local role authenticated;
select set_config('fixture.custom',(nuet_api.start_custom_mock(2,300,gen_random_uuid(),
  topic_ids=>array['bb200000-0000-4000-8000-000000000001']::uuid[])#>'{data,exam}')::text,true) is not null;
select is(current_setting('fixture.custom')::jsonb->>'kind','custom','Premium custom attempt has a separate kind');
select ok(current_setting('fixture.custom') like '%Bank fixture%' and current_setting('fixture.custom') not like '%Mathematics fixture%',
  'custom mock pins Bank questions exclusively');
select is(nuet_api.abandon_mock((current_setting('fixture.custom')::jsonb->>'attemptId')::uuid,1,gen_random_uuid())
  #>>'{data,status}','abandoned','explicit abandon closes the attempt');
select is(nuet_api.get_mock_review((current_setting('fixture.custom')::jsonb->>'attemptId')::uuid)#>>'{error,code}',
  'NOT_FOUND','abandoned attempt never exposes answer keys');

set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000001","session_id":"bb100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.exam_correction',(nuet_api.admin_correction_preview(current_setting('fixture.first_revision')::uuid,
  'bb600000-0000-4000-8000-000000000002','Correct the synthetic exam answer')->'data')::text,true) is not null;
select is(current_setting('fixture.exam_correction')::jsonb#>>'{manifest,exam_changes}','1','correction preview counts the affected exam answer');
select is(nuet_api.admin_apply_correction((current_setting('fixture.exam_correction')::jsonb->>'review_id')::uuid,
  current_setting('fixture.exam_correction')::jsonb->>'manifest_hash',gen_random_uuid())->>'ok','true',
  'approval applies exam correction atomically');
set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000002","session_id":"bb100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_mock_result(current_setting('fixture.exam_id')::uuid)#>>'{data,correct}','0','corrected mock shows revised raw score');
select is(nuet_api.get_analytics()#>>'{data,mocks,best,0,correct_count}','0','analytics reads the corrected raw score');
select is(nuet_api.get_dashboard()#>>'{data,mocks,latest,total_count}','60','dashboard keeps the original denominator after correction');
reset role;

-- Backdate a synthetic exam at issuance to model a learner who disconnects for both sections.
-- The published format and its immutable section durations remain intact.
insert into nuet_private.access_leases(account_id,feature,source_type,session_id,plan_version_id,granted_at,expires_at)
select 'bb000000-0000-4000-8000-000000000003','mock','exam','bb800000-0000-4000-8000-000000000001',
  id,statement_timestamp()-interval '3 hours',statement_timestamp()-interval '3 hours'+interval '125 minutes'
from nuet_private.plan_versions where code='premium' and version=1;
insert into nuet_private.mock_attempts(id,account_id,mock_version_id,kind,format_id,lease_id,started_at)
select l.session_id,l.account_id,p.live_version_id,'full',current_setting('fixture.exam_format')::uuid,l.id,l.granted_at
from nuet_private.access_leases l cross join nuet_private.mock_papers p
where l.session_id='bb800000-0000-4000-8000-000000000001' and p.id=current_setting('fixture.paper')::uuid;
insert into nuet_private.exam_section_attempts(mock_attempt_id,account_id,source_section_id,position,title,duration_seconds)
select a.id,a.account_id,s.id,s.position,s.title,s.duration_seconds
from nuet_private.mock_attempts a join nuet_private.mock_sections s on s.mock_version_id=a.mock_version_id
where a.id='bb800000-0000-4000-8000-000000000001';
insert into nuet_private.exam_items(section_attempt_id,mock_attempt_id,account_id,position,question_id,question_revision_id,option_order)
select s.id,a.id,a.account_id,q.position,q.question_id,q.question_revision_id,
  array['bb600000-0000-4000-8000-000000000001','bb600000-0000-4000-8000-000000000002']::uuid[]
from nuet_private.mock_attempts a join nuet_private.exam_section_attempts s on s.mock_attempt_id=a.id
join nuet_private.mock_questions q on q.mock_section_id=s.source_section_id
where a.id='bb800000-0000-4000-8000-000000000001';
insert into nuet_private.exam_answers(item_id,account_id,selected_option_id)
select i.id,i.account_id,case when s.position=0 and i.position=1 then 'bb600000-0000-4000-8000-000000000001'::uuid end
from nuet_private.exam_items i join nuet_private.exam_section_attempts s on s.id=i.section_attempt_id
where i.mock_attempt_id='bb800000-0000-4000-8000-000000000001';
select nuet_private.open_exam_section(s.id,a.started_at) from nuet_private.exam_section_attempts s
join nuet_private.mock_attempts a on a.id=s.mock_attempt_id
where a.id='bb800000-0000-4000-8000-000000000001' and s.position=0;
select set_config('fixture.offline_first',(select id::text from nuet_private.exam_section_attempts
  where mock_attempt_id='bb800000-0000-4000-8000-000000000001' and position=0),true) is not null;
select set_config('fixture.offline_item',(select id::text from nuet_private.exam_items
  where section_attempt_id=current_setting('fixture.offline_first')::uuid and position=0),true) is not null;
select ok((select active from cron.job where jobname='nuethub-reconcile-due-exams'),'server reconciliation job is scheduled');
select ok(not has_function_privilege('authenticated','nuet_private.reconcile_due_exams()','EXECUTE'),
  'learner cannot invoke the private clock worker');
select ok(nuet_private.reconcile_due_exams()>=1,'the private clock reconciles disconnected exams without user input');
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"bb000000-0000-4000-8000-000000000003","session_id":"bb100000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select is(nuet_api.save_exam_answer('bb800000-0000-4000-8000-000000000001',current_setting('fixture.offline_first')::uuid,
  current_setting('fixture.offline_item')::uuid,'bb600000-0000-4000-8000-000000000002',1,gen_random_uuid())
  #>>'{error,code}','SECTION_CLOSED','late answer after background reconciliation is rejected');
select is(nuet_api.resume_mock('bb800000-0000-4000-8000-000000000001')#>>'{data,status}',
  'completed','both elapsed sections reconcile from a single callback');
select is(nuet_api.get_mock_result('bb800000-0000-4000-8000-000000000001')#>>'{data,correct}',
  '1','auto-close grades the last acknowledged answer only');
select is(nuet_api.get_mock_result('bb800000-0000-4000-8000-000000000001')#>>'{data,skipped}',
  '59','auto-close counts all unacknowledged answers as skipped');
do $$
declare size integer; created jsonb; closed jsonb;
begin
  for size in 1..2 loop
    created:=nuet_api.start_custom_mock(size,300,gen_random_uuid(),
      topic_ids=>array['bb200000-0000-4000-8000-000000000001']::uuid[]);
    if created->>'ok' is distinct from 'true' then raise exception 'Could not issue synthetic customs'; end if;
    closed:=nuet_api.finalize_mock((created#>>'{data,exam,attemptId}')::uuid,true,gen_random_uuid());
    if closed#>>'{data,status}' is distinct from 'completed' then raise exception 'Could not close synthetic customs'; end if;
  end loop;
end
$$;
select set_config('fixture.retake',nuet_api.start_mock(current_setting('fixture.paper')::uuid,gen_random_uuid())
  #>>'{data,exam,attemptId}',true) is not null;
select is(nuet_api.finalize_mock(current_setting('fixture.retake')::uuid,true,gen_random_uuid())#>>'{data,status}',
  'completed','full retake reaches completed history');
select is(nuet_api.get_analytics()#>>'{data,mocks,completed}','4','analytics counts completed exams and excludes an abandoned custom');
select is(nuet_api.get_analytics()#>>'{data,mocks,recent,0,retake}','true','the recent full retake is clearly identified');
select is(jsonb_array_length(nuet_api.get_analytics()#>'{data,mocks,best}'),3,'comparable best groups keep kind and denominator separate');
select is(nuet_api.get_analytics()#>>'{data,mocks,best,0,total_count}','1','one-question custom remains its own raw result');
select is(nuet_api.get_analytics()#>>'{data,mocks,best,1,total_count}','2','two-question custom remains its own raw result');
select is(nuet_api.get_analytics()#>>'{data,mocks,best,2,correct_count}','1','weaker full retake does not replace the comparable best score');
reset role;
select is((select count(*) from nuet_private.exam_section_attempts
  where mock_attempt_id='bb800000-0000-4000-8000-000000000001' and status='expired'),
  2::bigint,'both section deadlines elapsed');
select is((select extract(epoch from max(started_at)-min(started_at))::integer from nuet_private.exam_section_attempts
  where mock_attempt_id='bb800000-0000-4000-8000-000000000001'),3900,'section two auto-starts after exactly one hour and five minutes');
select is((select extract(epoch from finished_at-started_at)::integer from nuet_private.mock_attempts
  where id='bb800000-0000-4000-8000-000000000001'),7500,'offline attempt closes on its historical deadline');
select * from finish();
rollback;
