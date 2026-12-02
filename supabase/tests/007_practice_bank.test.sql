begin;
set local search_path = public, extensions;
select plan(50);

insert into auth.users(id,email,email_confirmed_at) values
  ('e0000000-0000-4000-8000-000000000001','practice-fixture-a@example.invalid',now()),
  ('e0000000-0000-4000-8000-000000000002','practice-fixture-b@example.invalid',now());
insert into auth.sessions(id,user_id) values
  ('e1000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000001'),
  ('e1000000-0000-4000-8000-000000000002','e0000000-0000-4000-8000-000000000002');
insert into nuet_private.accounts(id) values
  ('e0000000-0000-4000-8000-000000000001'),('e0000000-0000-4000-8000-000000000002');
insert into nuet_private.topics(id,subject_id,code,title)
  select 'e2000000-0000-4000-8000-000000000001',id,'sql-practice-fixture','Local synthetic practice topic'
  from nuet_private.subjects where code = 'math';
insert into nuet_private.questions(id,owner_kind)
  select ('e3000000-0000-4000-8000-00000000000' || item)::uuid,'bank' from generate_series(1,3) item order by item;
insert into nuet_private.assets(id,storage_key,content_sha256,content_type,byte_size,w,h,state,uploader_id)
  select ('e4000000-0000-4000-8000-00000000000' || item)::uuid,
    'e0000000-0000-4000-8000-000000000001/e4000000-0000-4000-8000-00000000000' || item,
    sha256(convert_to(item::text,'UTF8')), 'image/png',100,12,12,'ready','e0000000-0000-4000-8000-000000000001'
  from generate_series(1,2) item;
insert into nuet_private.question_versions(id,question_id,version_no,semantic_epoch,subject_id,topic_id,
  difficulty,prompt_blocks,option_blocks,explanation_blocks,source,license,rights_confirmed,access_tier,created_by)
select ('e5000000-0000-4000-8000-00000000000' || item)::uuid, ('e3000000-0000-4000-8000-00000000000' || item)::uuid,
  1,1,t.subject_id,t.id,'easy',
  case item when 1 then '[{"type":"text","data":"Sample check prompt"},{"type":"image","data":{"assetId":"e4000000-0000-4000-8000-000000000001","alt":"Diagram"}}]'::jsonb
    when 2 then '[{"type":"text","data":"Second free prompt"}]'::jsonb
    else '[{"type":"text","data":"Premiumsecret keyword"}]'::jsonb end,
  '[{"id":"e6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"e6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]',
  case item when 1 then '[{"type":"text","data":"Answer details"},{"type":"image","data":{"assetId":"e4000000-0000-4000-8000-000000000002","alt":"Explain"}}]'::jsonb
    else '[{"type":"text","data":"Synthetic explanation"}]'::jsonb end,
  'SQL fixture','Synthetic',true,case item when 3 then 'premium' else 'free' end,'e0000000-0000-4000-8000-000000000001'
from nuet_private.topics t cross join generate_series(1,3) item where t.id = 'e2000000-0000-4000-8000-000000000001';
insert into nuet_private.question_keys(revision_id,correct_option_id)
  select ('e5000000-0000-4000-8000-00000000000' || item)::uuid,'e6000000-0000-4000-8000-000000000002'
  from generate_series(1,3) item;
insert into nuet_private.question_assets(revision_id,asset_id,purpose) values
  ('e5000000-0000-4000-8000-000000000001','e4000000-0000-4000-8000-000000000001','prompt'),
  ('e5000000-0000-4000-8000-000000000001','e4000000-0000-4000-8000-000000000002','explanation');
update nuet_private.question_versions set immutable_at = clock_timestamp()
  where topic_id = 'e2000000-0000-4000-8000-000000000001';
update nuet_private.questions q set live_revision_id = v.id, status = 'published' from nuet_private.question_versions v
  where v.question_id = q.id and v.topic_id = 'e2000000-0000-4000-8000-000000000001';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000001","session_id":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.bank_page(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[]) #>> '{data,total}',
  '3', 'published bank metadata includes premium item');
select is(nuet_api.bank_page(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[])
  #>> '{data,items,2,lockReason}', 'premium_required', 'free user gets only premium lock metadata');
select is(nuet_api.bank_page(search => 'Premiumsecret') #>> '{data,total}', '0', 'premium search terms and counts are excluded');
select is(nuet_api.bank_page(search => 'Sample check') #>> '{data,items,0,id}', 'e3000000-0000-4000-8000-000000000001',
  'search matches eligible prompt and returns only metadata');
select ok(not (nuet_api.bank_page(search => 'Sample check') #> '{data,items,0}' ?| array[
  'prompt','options','correctOptionId','explanation','semantic_epoch','live_id']), 'bank page never returns prompt, key or private revision');
select set_config('fixture.bank_cursor', (nuet_api.bank_page(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[],
  page_size => 1) #> '{data,next_cursor}')::text, true) is not null as fixture_cursor;
select is(nuet_api.bank_page(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[],
  after_bank_number => (current_setting('fixture.bank_cursor')::jsonb->>'bankNumber')::bigint,
  after_id => (current_setting('fixture.bank_cursor')::jsonb->>'id')::uuid, page_size => 1) #>> '{data,items,0,id}',
  'e3000000-0000-4000-8000-000000000002', 'cursor pages without skipping or repeating');
select is(nuet_api.start_practice('bank',gen_random_uuid(),ordered_question_ids =>
  array['e3000000-0000-4000-8000-000000000003']::uuid[]) #>> '{error,code}', 'NOT_FOUND', 'premium question cannot be pinned by free actor');
select is(nuet_api.start_practice('generated',gen_random_uuid(),topic_ids =>
  array['e2000000-0000-4000-8000-000000000001']::uuid[],desired_count => 3) #>> '{error,details,eligible_count}',
  '2', 'generated practice offers the exact smaller pool without starting');

select set_config('fixture.prac_start',(nuet_api.start_practice('bank','e7000000-0000-4000-8000-000000000001',
  ordered_question_ids => array['e3000000-0000-4000-8000-000000000001','e3000000-0000-4000-8000-000000000002']::uuid[])
  #> '{data,session}')::text,true) is not null as fixture_practice;
select set_config('fixture.prac_session',current_setting('fixture.prac_start')::jsonb->>'sessionId',true) is not null as fixture_session;
select set_config('fixture.prac_item',current_setting('fixture.prac_start')::jsonb #>> '{items,0,itemId}',true) is not null as fixture_item;
select is(current_setting('fixture.prac_start')::jsonb->>'status','open','practice opens real session');
select is(current_setting('fixture.prac_start')::jsonb #>> '{items,0,question,revisionId}',
  'e5000000-0000-4000-8000-000000000001','item pins exact published revision');
select ok(not (current_setting('fixture.prac_start')::jsonb #> '{items,0}' ? 'checked')
  and not (current_setting('fixture.prac_start')::jsonb #> '{items,0,question}' ?| array['correctOptionId','explanation']),
  'snapshot has no correctness or explanation before check');
select is(nuet_api.start_practice('bank','e7000000-0000-4000-8000-000000000001',
  ordered_question_ids => array['e3000000-0000-4000-8000-000000000001','e3000000-0000-4000-8000-000000000002']::uuid[])
  #>> '{data,session,sessionId}',current_setting('fixture.prac_session'),'start retry returns original session');
select is(nuet_api.start_practice('bank',gen_random_uuid(),ordered_question_ids => array['e3000000-0000-4000-8000-000000000001']::uuid[])
  #>> '{error,code}', 'ACTIVE_SESSION', 'replacement requires naming the current session');
select is(nuet_api.practice_asset_location('e4000000-0000-4000-8000-000000000002',current_setting('fixture.prac_session')::uuid,
  current_setting('fixture.prac_item')::uuid,'explanation') #>> '{error,code}', 'NOT_FOUND','explanation media stays private before grading');
select is(nuet_api.practice_asset_location('e4000000-0000-4000-8000-000000000001',current_setting('fixture.prac_session')::uuid,
  current_setting('fixture.prac_item')::uuid,'prompt')->>'ok', 'true','prompt media is scoped to active pinned item');

select is(nuet_api.set_bookmark('e3000000-0000-4000-8000-000000000001',true,'e7000000-0000-4000-8000-000000000002')
  #>> '{data,bookmarked}','true','new bookmark saved as a desired value');
select is(nuet_api.set_bookmark('e3000000-0000-4000-8000-000000000001',false,gen_random_uuid())
  #>> '{data,bookmarked}','false','removing a bookmark is absolute');
select is(nuet_api.set_bookmark('e3000000-0000-4000-8000-000000000001',true,'e7000000-0000-4000-8000-000000000002')
  #>> '{data,bookmarked}','false','retrying a stale add does not overwrite later removal');
select is(nuet_api.report_question(current_setting('fixture.prac_item')::uuid,'e5000000-0000-4000-8000-000000000003',
  'typo','optional',gen_random_uuid()) #>> '{error,code}','NOT_FOUND','report cannot supply wrong revision');
select set_config('fixture.report', (nuet_api.report_question(current_setting('fixture.prac_item')::uuid,
  'e5000000-0000-4000-8000-000000000001','typo','optional',gen_random_uuid())->'data')::text, true) is not null as fixture_report;
select is(nuet_api.report_question(current_setting('fixture.prac_item')::uuid,
  'e5000000-0000-4000-8000-000000000001','typo','repeat',gen_random_uuid())->'data',
  current_setting('fixture.report')::jsonb,'same reason on same pinned item returns existing report');

set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000002","session_id":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(nuet_api.resume_practice(current_setting('fixture.prac_session')::uuid) #>> '{error,code}',
  'NOT_FOUND','B cannot resume A practice');
select is(nuet_api.practice_asset_location('e4000000-0000-4000-8000-000000000001',current_setting('fixture.prac_session')::uuid,
  current_setting('fixture.prac_item')::uuid,'prompt') #>> '{error,code}', 'NOT_FOUND','B cannot get A media access');
select is(nuet_api.check_practice_answer(current_setting('fixture.prac_session')::uuid,current_setting('fixture.prac_item')::uuid,
  'e5000000-0000-4000-8000-000000000001','e6000000-0000-4000-8000-000000000002',1,gen_random_uuid())
  #>> '{error,code}','NOT_FOUND','B cannot grade A item');
select is(nuet_api.admin_reports() #>> '{error,code}','PERMISSION_DENIED','learner cannot list reports');

set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000001","session_id":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.save_practice_draft(current_setting('fixture.prac_session')::uuid,current_setting('fixture.prac_item')::uuid,
  'e6000000-0000-4000-8000-000000000002',1,gen_random_uuid()) #>> '{data,itemRevision}','2','draft save advances item revision');
select is(nuet_api.save_practice_draft(current_setting('fixture.prac_session')::uuid,current_setting('fixture.prac_item')::uuid,
  null,1,gen_random_uuid()) #>> '{error,code}','REVISION_CONFLICT','stale tab cannot overwrite selection');
select is(nuet_api.resume_practice(current_setting('fixture.prac_session')::uuid) #>> '{data,items,0,draftOptionId}',
  'e6000000-0000-4000-8000-000000000002','resume sees server-acknowledged choice');
select set_config('fixture.first_check',(nuet_api.check_practice_answer(current_setting('fixture.prac_session')::uuid,
  current_setting('fixture.prac_item')::uuid,'e5000000-0000-4000-8000-000000000001','e6000000-0000-4000-8000-000000000002',
  2,'e7000000-0000-4000-8000-000000000003')->'data')::text,true) is not null as fixture_check;
select is(current_setting('fixture.first_check')::jsonb #>> '{checked,correct}','true','server grades pinned exact key');
select is(nuet_api.check_practice_answer(current_setting('fixture.prac_session')::uuid,current_setting('fixture.prac_item')::uuid,
  'e5000000-0000-4000-8000-000000000001','e6000000-0000-4000-8000-000000000002',2,'e7000000-0000-4000-8000-000000000003')->'data',
  current_setting('fixture.first_check')::jsonb,'retry returns same existing grade');
select is(nuet_api.practice_asset_location('e4000000-0000-4000-8000-000000000002',current_setting('fixture.prac_session')::uuid,
  current_setting('fixture.prac_item')::uuid,'explanation')->>'ok', 'true','explanation media is eligible only after check');
select is(nuet_api.bank_page(search => 'Sample check') #>> '{data,items,0,status}', 'first_correct','latest epoch status reflects own attempt');
select is(nuet_api.finish_practice(current_setting('fixture.prac_session')::uuid,false,1,gen_random_uuid())
  #>> '{error,code}','CONFIRM_UNANSWERED','unfinished practice requires explicit consent');
select is((nuet_api.finish_practice(current_setting('fixture.prac_session')::uuid,true,1,'e7000000-0000-4000-8000-000000000004')
  #> '{data,score}') - array['finishedAt','scoreRevision','stagePassed'], '{"correct":1,"answered":1,"total":2,"skipped":1}'::jsonb,
  'raw score counts every pinned item in denominator');
select is(nuet_api.resume_practice(current_setting('fixture.prac_session')::uuid) #> '{data,items,1,question}',
  'null'::jsonb,'closed practice hides unchecked question and feedback');
select is(nuet_api.practice_history() #>> '{data,items,0,id}', current_setting('fixture.prac_session'),'owned history is available');
reset role;
select is((select count(*) from nuet_private.question_attempts where session_id = current_setting('fixture.prac_session')::uuid),
  1::bigint,'successful grade replay inserted one immutable event');

insert into auth.users(id,email,email_confirmed_at)
values ('e0000000-0000-4000-8000-000000000003','practice-fixture-admin@example.invalid',now());
insert into auth.sessions(id,user_id,aal)
values ('e1000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000003','aal2');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
values ('e1100000-0000-4000-8000-000000000003','e1000000-0000-4000-8000-000000000003','totp',now(),now());
insert into nuet_private.accounts(id) values ('e0000000-0000-4000-8000-000000000003');
insert into nuet_private.user_roles(account_id,role) values ('e0000000-0000-4000-8000-000000000003','admin');
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000003","session_id":"e1000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_reports() #>> '{data,items,0,id}', current_setting('fixture.report')::jsonb->>'id',
  'MFA-verified moderator can list pending reports');
select is(nuet_api.admin_report_resolve((current_setting('fixture.report')::jsonb->>'id')::uuid,'resolved',
  'Synthetic investigation complete',2,gen_random_uuid()) #>> '{error,code}','REVISION_CONFLICT','stale moderation fails');
select is(nuet_api.admin_report_resolve((current_setting('fixture.report')::jsonb->>'id')::uuid,'resolved',
  'Synthetic investigation complete',1,gen_random_uuid()) #>> '{data,status}','resolved','report is resolved with reason');
select set_config('fixture.correction',(nuet_api.admin_correction_preview('e5000000-0000-4000-8000-000000000001',
  'e6000000-0000-4000-8000-000000000001','Synthetic correction of the answer key')->'data')::text,true) is not null as fixture_correction;
select is(current_setting('fixture.correction')::jsonb #>> '{manifest,practice_change_to_incorrect}', '1',
  'correction review shows exact count of affected prior grades');
select is(nuet_api.admin_apply_correction((current_setting('fixture.correction')::jsonb->>'review_id')::uuid,
  current_setting('fixture.correction')::jsonb->>'manifest_hash','e7000000-0000-4000-8000-000000000005')
  #>> '{data,practice_events_adjusted}','1','audited correction appends one effective adjustment');
set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000001","session_id":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.resume_practice(current_setting('fixture.prac_session')::uuid) #>> '{data,score,correct}', '0',
  'finished session projects corrected raw score');
select is(nuet_api.resume_practice(current_setting('fixture.prac_session')::uuid) #>> '{data,items,0,checked,correctOptionId}',
  'e6000000-0000-4000-8000-000000000001','prior checked answer displays corrected key');
select is(nuet_api.bank_page(search => 'Sample check') #>> '{data,items,0,status}', 'incorrect','bank evidence reflects effective correctness');
select is(nuet_api.bank_page(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[])
  #>> '{data,items,0,status}', 'incorrect', 'fast browse applies the same correction to the item');
select is(nuet_api.bank_facets(topic_ids => array['e2000000-0000-4000-8000-000000000001']::uuid[])
  #>> '{data,facets,statuses,incorrect}', '1', 'fast browse applies the same correction to exact status totals');
reset role;
select is((select original_correct from nuet_private.question_attempts where session_id = current_setting('fixture.prac_session')::uuid),
  true,'original grade evidence remains unchanged');
select is((select correct_option_id from nuet_private.question_keys where revision_id = 'e5000000-0000-4000-8000-000000000001'),
  'e6000000-0000-4000-8000-000000000002'::uuid,'original pinned key remains immutable');

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e0000000-0000-4000-8000-000000000002","session_id":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('fixture.expiring_practice',(nuet_api.start_practice('bank',gen_random_uuid(),
  ordered_question_ids => array['e3000000-0000-4000-8000-000000000002']::uuid[]) #> '{data,session}')::text,true)
  is not null as expiring_practice;
reset role;
update nuet_private.practice_sessions set started_at = now() - interval '8 days', expires_at = now() - interval '1 day'
  where id = (current_setting('fixture.expiring_practice')::jsonb->>'sessionId')::uuid;
set local role authenticated;
select is(nuet_api.check_practice_answer((current_setting('fixture.expiring_practice')::jsonb->>'sessionId')::uuid,
  (current_setting('fixture.expiring_practice')::jsonb #>> '{items,0,itemId}')::uuid,
  'e5000000-0000-4000-8000-000000000002','e6000000-0000-4000-8000-000000000002',1,gen_random_uuid())
  #>> '{error,code}','SESSION_CLOSED','database rejects checks after lease deadline');
select is(nuet_api.resume_practice((current_setting('fixture.expiring_practice')::jsonb->>'sessionId')::uuid)
  #>> '{data,status}','expired','resume reconciles expired session durably');
reset role;
select * from finish();
rollback;
