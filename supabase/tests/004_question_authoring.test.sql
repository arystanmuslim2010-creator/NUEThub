begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

insert into auth.users(id, email, email_confirmed_at) values
  ('b0000000-0000-4000-8000-000000000001', 'test-content-editor@example.invalid', now()),
  ('b0000000-0000-4000-8000-000000000002', 'test-content-student@example.invalid', now());
insert into auth.sessions(id, user_id) values
  ('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001'),
  ('b1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002');
insert into nuet_private.accounts(id) values
  ('b0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002');
insert into nuet_private.user_roles(account_id, role) values
  ('b0000000-0000-4000-8000-000000000001', 'editor'),
  ('b0000000-0000-4000-8000-000000000002', 'student');

select set_config('fixture.content_subject', id::text, true) is not null as fixture_subject
from nuet_private.subjects where code = 'math';
insert into nuet_private.topics(id, subject_id, code, title)
  values ('b2000000-0000-4000-8000-000000000001', current_setting('fixture.content_subject')::uuid,
    'sql-authoring-topic', 'Synthetic SQL authoring topic');
insert into nuet_private.paths(id, subject_id, title)
  values ('b3000000-0000-4000-8000-000000000001', current_setting('fixture.content_subject')::uuid, 'Synthetic authoring path');
insert into nuet_private.stages(id, path_id)
  values ('b4000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001');
select set_config('fixture.content_draft', jsonb_build_object(
  'subject_id', current_setting('fixture.content_subject'), 'topic_id', 'b2000000-0000-4000-8000-000000000001',
  'difficulty', 'easy', 'prompt_blocks', '[{"type":"text","data":"Synthetic authoring prompt"}]'::jsonb,
  'option_blocks', '[{"id":"b6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"b6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]'::jsonb,
  'explanation_blocks', '[{"type":"text","data":"Synthetic authoring explanation"}]'::jsonb,
  'source', 'SQL test','license', 'Synthetic fixture','rights_confirmed', true, 'access_tier', 'free',
  'correct_option_id', 'b6000000-0000-4000-8000-000000000001'
)::text, true) is not null as fixture_draft;

select ok(not has_function_privilege('anon', 'nuet_api.admin_get_draft(uuid,uuid)', 'EXECUTE'),
  'anonymous role cannot use draft endpoint');
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"b0000000-0000-4000-8000-000000000002","session_id":"b1000000-0000-4000-8000-000000000002","role":"authenticated","user_metadata":{"role":"editor"}}';
select is(nuet_api.admin_taxonomy_list() #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot get staff taxonomy');
select is(nuet_api.admin_bank_catalog() #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot list the editorial bank');
select is(nuet_api.admin_media_catalog('word') #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot list unpublished vocabulary');
select ok(not has_function_privilege('anon', 'nuet_api.admin_media_catalog(text,uuid,text,text,text,uuid)', 'EXECUTE'),
  'anonymous role cannot use the editorial catalogue');
select is(nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb,
  'b7000000-0000-4000-8000-000000000001') #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot write using forged metadata');

set local "request.jwt.claims" = '{"sub":"b0000000-0000-4000-8000-000000000001","session_id":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.admin_save_taxonomy('topic', jsonb_build_object('subject_id', current_setting('fixture.content_subject'),
  'code', 'sql-editor-created', 'title', 'New synthetic topic'), 0, 'b7000000-0000-4000-8000-000000000010') #>> '{data,revision}',
  '1', 'editor can create a topic');
select is(nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb ||
  '{"correct_option_id":"b6000000-0000-4000-8000-000000000003"}', 'b7000000-0000-4000-8000-000000000011') #>> '{error,code}',
  'VALIDATION_ERROR', 'unknown correct option is rejected and leaves no draft');
select is(nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb ||
  '{"prompt_blocks":[{"type":"image","data":{"assetId":"b8000000-0000-4000-8000-000000000001","alt":"missing"}}]}',
  'b7000000-0000-4000-8000-000000000012') #>> '{error,code}', 'VALIDATION_ERROR', 'missing media is rejected');
select set_config('fixture.content_create', nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb,
  'b7000000-0000-4000-8000-000000000013')::text, true) is not null as fixture_created;
select is(current_setting('fixture.content_create')::jsonb #>> '{data,status}', 'draft', 'editor creates a real bank draft');
select is(nuet_api.admin_bank_catalog(search_text => 'synthetic authoring prompt', status_filter => 'draft') #>> '{data,total}',
  '1', 'editorial search filters the full bank by prompt before pagination');
select is(nuet_api.admin_bank_catalog(search_text => 'synthetic authoring prompt', status_filter => 'published') #>> '{data,total}',
  '0', 'the status filter excludes an unpublished question');
select ok(not ((nuet_api.admin_bank_catalog(search_text => 'synthetic authoring prompt') #> '{data,items,0}') ? 'correct_option_id'),
  'the editorial catalogue omits answer keys');
select is(nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb,
  'b7000000-0000-4000-8000-000000000013')->'data', current_setting('fixture.content_create')::jsonb->'data',
  'create retry returns the same version and number');
select is(nuet_api.admin_create_question('bank', current_setting('fixture.content_draft')::jsonb || '{"difficulty":"hard"}',
  'b7000000-0000-4000-8000-000000000013') #>> '{error,code}', 'IDEMPOTENCY_CONFLICT', 'create replay with changes is denied');

select set_config('fixture.content_id', current_setting('fixture.content_create')::jsonb #>> '{data,id}', true) is not null as fixture_id;
select set_config('fixture.content_revision', current_setting('fixture.content_create')::jsonb #>> '{data,revision_id}', true)
  is not null as fixture_revision;
select is(nuet_api.admin_get_draft(current_setting('fixture.content_id')::uuid) #>> '{data,draft,correct_option_id}',
  'b6000000-0000-4000-8000-000000000001', 'staff preview has a scoped key');
select is(nuet_api.admin_save_question_draft(current_setting('fixture.content_id')::uuid, current_setting('fixture.content_draft')::jsonb ||
  '{"difficulty":"hard"}', 1, 'b7000000-0000-4000-8000-000000000014') #>> '{data,revision}',
  '2', 'saving a draft creates a new identity revision');
select is(nuet_api.admin_save_question_draft(current_setting('fixture.content_id')::uuid, current_setting('fixture.content_draft')::jsonb,
  1, 'b7000000-0000-4000-8000-000000000015') #>> '{error,code}', 'REVISION_CONFLICT', 'stale edit cannot replace a later draft');
select is(nuet_api.admin_get_draft(current_setting('fixture.content_id')::uuid, current_setting('fixture.content_revision')::uuid)
  #>> '{data,draft,difficulty}', 'easy', 'explicit saved preview is immutable');
select is(nuet_api.admin_get_draft(current_setting('fixture.content_id')::uuid) #>> '{data,draft,difficulty}', 'hard',
  'latest preview returns the new draft');

select set_config('fixture.content_copy', nuet_api.admin_copy_question(current_setting('fixture.content_revision')::uuid, 'stage',
  current_setting('fixture.content_subject')::uuid, null, 'b7000000-0000-4000-8000-000000000016',
  'b4000000-0000-4000-8000-000000000001')::text, true) is not null as fixture_copied;
select ok((current_setting('fixture.content_copy')::jsonb #>> '{data,id}') <> current_setting('fixture.content_id')
  and (current_setting('fixture.content_copy')::jsonb #>> '{data,bank_number}') is null,
  'explicit stage copy has an independent identity and no bank number');
select is(nuet_api.admin_get_draft((current_setting('fixture.content_copy')::jsonb #>> '{data,id}')::uuid)
  #>> '{data,draft,rights_confirmed}', 'false', 'author must confirm rights for the copy');
select is(nuet_api.admin_question_list('stage', 'b4000000-0000-4000-8000-000000000001') #>> '{data,items,0,id}',
  current_setting('fixture.content_copy')::jsonb #>> '{data,id}', 'list is scoped to the stage');

reset role;
update nuet_private.user_roles set revoked_at = clock_timestamp() where account_id = 'b0000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(nuet_api.admin_get_draft(current_setting('fixture.content_id')::uuid) #>> '{error,code}', 'PERMISSION_DENIED',
  'staff rights are rechecked after role revocation');
reset role;
select is((select count(*) from nuet_private.audit_logs where actor_id = 'b0000000-0000-4000-8000-000000000001'
  and action in ('question.create', 'question.save', 'question.copy')), 3::bigint, 'writes audit once and failed writes leave no audit');
select is((select count(*) from nuet_private.question_versions where created_by = 'b0000000-0000-4000-8000-000000000001'),
  3::bigint, 'no partial versions from failed authoring');
select * from finish();
rollback;
