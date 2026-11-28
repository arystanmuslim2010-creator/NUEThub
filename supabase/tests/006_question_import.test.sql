begin;
set local search_path = public, extensions;
select plan(16);

insert into auth.users(id,email,email_confirmed_at) values
  ('d0000000-0000-4000-8000-000000000001','import-fixture-a@example.invalid',now()),
  ('d0000000-0000-4000-8000-000000000002','import-fixture-b@example.invalid',now());
insert into auth.sessions(id,user_id) values
  ('d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001'),
  ('d1000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000002');
insert into nuet_private.accounts(id) values
  ('d0000000-0000-4000-8000-000000000001'), ('d0000000-0000-4000-8000-000000000002');
insert into nuet_private.user_roles(account_id,role) values
  ('d0000000-0000-4000-8000-000000000001','editor'), ('d0000000-0000-4000-8000-000000000002','editor');
insert into nuet_private.topics(id,subject_id,code,title)
  select 'd2000000-0000-4000-8000-000000000001',id,'sql-import-fixture','Local synthetic topic'
  from nuet_private.subjects where code = 'math';
select set_config('fixture.import_draft', jsonb_build_object(
  'subject_id', subject_id, 'topic_id', id, 'difficulty', 'easy',
  'prompt_blocks', '[{"type":"text","data":"Local synthetic import prompt A"}]'::jsonb,
  'option_blocks', '[{"id":"d6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"d6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]'::jsonb,
  'explanation_blocks', '[{"type":"text","data":"Local explanation"}]'::jsonb,
  'source', 'SQL test','license','Synthetic fixture','rights_confirmed',true,'access_tier','free',
  'correct_option_id','d6000000-0000-4000-8000-000000000001'
)::text, true) is not null as fixture_draft
from nuet_private.topics where id = 'd2000000-0000-4000-8000-000000000001';
select set_config('fixture.import_rows', jsonb_build_array(
  jsonb_build_object('question_ref', 'q-1', 'draft', current_setting('fixture.import_draft')::jsonb),
  jsonb_build_object('question_ref', 'q-2', 'draft', current_setting('fixture.import_draft')::jsonb ||
    '{"prompt_blocks":[{"type":"text","data":"Local synthetic import prompt B"}]}'::jsonb)
)::text, true) is not null as fixture_rows;

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"d0000000-0000-4000-8000-000000000001","session_id":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.admin_import_stage('bank', '[]', gen_random_uuid()) #>> '{error,code}',
  'VALIDATION_ERROR', 'empty batch refuses staging');
select is(nuet_api.admin_import_stage('bank', (select jsonb_agg(null::jsonb) from generate_series(1,501)),
  gen_random_uuid()) #>> '{error,code}', 'VALIDATION_ERROR', 'row count is bounded');
select is(nuet_api.admin_import_stage('bank', jsonb_build_array(repeat('a',10485760)),
  gen_random_uuid()) #>> '{error,code}', 'VALIDATION_ERROR', 'size is bounded at 10 MiB');
select set_config('fixture.bad_batch', (nuet_api.admin_import_stage('bank', jsonb_build_array(
  current_setting('fixture.import_rows')::jsonb->0,
  jsonb_build_object('question_ref','q-2','draft',current_setting('fixture.import_draft')::jsonb ||
    '{"rights_confirmed":false,"correct_option_id":"11111111-1111-1111-1111-111111111111"}')
), 'd7000000-0000-4000-8000-000000000001')->'data')::text, true) is not null as fixture_bad;
select is(current_setting('fixture.bad_batch')::jsonb->>'valid', 'false', 'preview detects invalid batch');
select is(current_setting('fixture.bad_batch')::jsonb #> '{rows,0,errors}', '[]'::jsonb, 'valid row has no errors');
select is(current_setting('fixture.bad_batch')::jsonb #> '{rows,1,errors}', '["RIGHTS_REQUIRED","INVALID_KEY"]'::jsonb,
  'invalid row exposes useful structured errors');
select is(nuet_api.admin_commit_import((current_setting('fixture.bad_batch')::jsonb->>'batch_id')::uuid,
  current_setting('fixture.bad_batch')::jsonb->>'manifest_hash', gen_random_uuid()) #>> '{error,code}', 'VALIDATION_ERROR',
  'mixed batch commits no drafts');
select set_config('fixture.good_batch', (nuet_api.admin_import_stage('bank', current_setting('fixture.import_rows')::jsonb,
  'd7000000-0000-4000-8000-000000000002')->'data')::text, true) is not null as fixture_good;
select is(current_setting('fixture.good_batch')::jsonb->>'valid', 'true', 'separate valid batch previews');
select is(nuet_api.admin_import_stage('bank', current_setting('fixture.import_rows')::jsonb,
  'd7000000-0000-4000-8000-000000000002')->'data', current_setting('fixture.good_batch')::jsonb, 'review retry is identical');
select is(nuet_api.admin_commit_import((current_setting('fixture.good_batch')::jsonb->>'batch_id')::uuid,
  repeat('0',64), gen_random_uuid()) #>> '{error,code}', 'REVISION_CONFLICT', 'cannot change reviewed batch hash');

set local "request.jwt.claims" = '{"sub":"d0000000-0000-4000-8000-000000000002","session_id":"d1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(nuet_api.admin_commit_import((current_setting('fixture.good_batch')::jsonb->>'batch_id')::uuid,
  current_setting('fixture.good_batch')::jsonb->>'manifest_hash', gen_random_uuid()) #>> '{error,code}', 'NOT_FOUND',
  'another editor cannot commit a foreign batch');
select set_config('fixture.racing_batch', (nuet_api.admin_import_stage('bank', current_setting('fixture.import_rows')::jsonb,
  gen_random_uuid())->'data')::text, true) is not null as fixture_concurrent_review;
set local "request.jwt.claims" = '{"sub":"d0000000-0000-4000-8000-000000000001","session_id":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('fixture.import_commit', (nuet_api.admin_commit_import((current_setting('fixture.good_batch')::jsonb->>'batch_id')::uuid,
  current_setting('fixture.good_batch')::jsonb->>'manifest_hash', 'd7000000-0000-4000-8000-000000000003')->'data')::text,
  true) is not null as fixture_committed;
select is(current_setting('fixture.import_commit')::jsonb->>'count', '2', 'commits all valid rows');
select is(nuet_api.admin_commit_import((current_setting('fixture.good_batch')::jsonb->>'batch_id')::uuid,
  current_setting('fixture.good_batch')::jsonb->>'manifest_hash', gen_random_uuid())->'data',
  current_setting('fixture.import_commit')::jsonb, 'batch-level idempotency prevents double import even with new request ID');
set local "request.jwt.claims" = '{"sub":"d0000000-0000-4000-8000-000000000002","session_id":"d1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(nuet_api.admin_commit_import((current_setting('fixture.racing_batch')::jsonb->>'batch_id')::uuid,
  current_setting('fixture.racing_batch')::jsonb->>'manifest_hash', gen_random_uuid()) #>> '{error,code}', 'REVISION_CONFLICT',
  'duplicate added after preview makes review stale');
select is(nuet_api.admin_import_stage('bank', current_setting('fixture.import_rows')::jsonb, gen_random_uuid())
  #>> '{data,rows,0,errors,0}', 'DUPLICATE_TARGET', 'detects a semantically duplicate question in the target');
reset role;
select is((select count(*) from nuet_private.questions q join nuet_private.question_versions v on v.id = q.draft_revision_id
  where q.status = 'draft' and q.live_revision_id is null and v.topic_id = 'd2000000-0000-4000-8000-000000000001'),
  2::bigint, 'success creates exactly two drafts and no publication');
select * from finish();
rollback;
