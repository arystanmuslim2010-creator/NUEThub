begin;
set local search_path = public, extensions;
select plan(33);

insert into auth.users(id, email, email_confirmed_at) values
  ('c0000000-0000-4000-8000-000000000001', 'test-content-admin@example.invalid', now()),
  ('c0000000-0000-4000-8000-000000000002', 'test-review-editor@example.invalid', now());
insert into auth.sessions(id, user_id, aal) values
  ('c1000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'aal2'),
  ('c1000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'aal1');
insert into auth.mfa_amr_claims(id, session_id, authentication_method, created_at, updated_at)
  values ('c1100000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'totp', now(), now());
insert into nuet_private.accounts(id) values
  ('c0000000-0000-4000-8000-000000000001'), ('c0000000-0000-4000-8000-000000000002');
insert into nuet_private.user_roles(account_id, role) values
  ('c0000000-0000-4000-8000-000000000001', 'admin'), ('c0000000-0000-4000-8000-000000000002', 'editor');
insert into nuet_private.topics(id, subject_id, code, title)
  select 'c2000000-0000-4000-8000-000000000001', id, 'sql-publication-topic', 'Synthetic topic'
  from nuet_private.subjects where code = 'math';
select set_config('fixture.publication_draft', jsonb_build_object(
  'subject_id', subject_id, 'topic_id', id, 'difficulty', 'easy',
  'prompt_blocks', '[{"type":"text","data":"Synthetic published prompt"}]'::jsonb,
  'option_blocks', '[{"id":"c6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"c6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]'::jsonb,
  'explanation_blocks', '[{"type":"text","data":"Synthetic explanation"}]'::jsonb,
  'source', 'SQL test','license', 'Synthetic fixture','rights_confirmed', true, 'access_tier', 'free',
  'correct_option_id', 'c6000000-0000-4000-8000-000000000001'
)::text, true) is not null as fixture_draft
from nuet_private.topics where id = 'c2000000-0000-4000-8000-000000000001';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"c0000000-0000-4000-8000-000000000002","session_id":"c1000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select set_config('fixture.created', (nuet_api.admin_create_question('bank', current_setting('fixture.publication_draft')::jsonb,
  'c7000000-0000-4000-8000-000000000001')->'data')::text, true) is not null as fixture_created;
select set_config('fixture.id', current_setting('fixture.created')::jsonb->>'id', true) is not null as fixture_id;
select is(nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  1, 'Synthetic review') #>> '{error,code}', 'PERMISSION_DENIED', 'editor cannot create publication approval');
select is(nuet_api.admin_publish(gen_random_uuid(), repeat('0',64), 1, gen_random_uuid()) #>> '{error,code}', 'PERMISSION_DENIED',
  'editor cannot apply an approval');
set local "request.jwt.claims" = '{"sub":"c0000000-0000-4000-8000-000000000001","session_id":"c1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  1, 'Synthetic review') #>> '{error,code}', 'SESSION_MFA_REQUIRED', 'standard publication needs a verified admin session');
set local "request.jwt.claims" = '{"sub":"c0000000-0000-4000-8000-000000000001","session_id":"c1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.pub_review', (nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  1, 'Synthetic review')->'data')::text, true) is not null as fixture_review;
select is(current_setting('fixture.pub_review')::jsonb #> '{manifest,findings}', '[]'::jsonb, 'valid draft is reviewable');
select is(nuet_api.admin_save_question_draft(current_setting('fixture.id')::uuid,
  current_setting('fixture.publication_draft')::jsonb || '{"difficulty":"medium"}',
  1, 'c7000000-0000-4000-8000-000000000002') #>> '{data,revision}', '2', 'new draft is saved after generating review');
select is(nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 1, gen_random_uuid()) #>> '{error,code}',
  'REVISION_CONFLICT', 'stale reviewed draft cannot be published');

select set_config('fixture.pub_review', (nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  2, 'Updated synthetic review')->'data')::text, true) is not null as fixture_review;
select is(nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  repeat('0',64), 2, gen_random_uuid()) #>> '{error,code}', 'REVISION_CONFLICT', 'manifest tampering is rejected');
select set_config('fixture.first_release', (nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 2,
  'c7000000-0000-4000-8000-000000000003')->'data')::text, true) is not null as fixture_release;
select is(current_setting('fixture.first_release')::jsonb->>'status', 'published', 'publisher advances live pointer atomically');
select is(nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 2, 'c7000000-0000-4000-8000-000000000003')->'data',
  current_setting('fixture.first_release')::jsonb, 'identical publish replay returns original receipt');
select is(nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 2, gen_random_uuid()) #>> '{error,code}', 'REVISION_CONFLICT',
  'review token cannot authorize a second publish');

select is(nuet_api.admin_save_question_draft(current_setting('fixture.id')::uuid,
  current_setting('fixture.publication_draft')::jsonb || '{"prompt_blocks":[{"type":"text","data":"Synthetic wording corrected"}]}',
  3, 'c7000000-0000-4000-8000-000000000004') #>> '{data,revision}', '4', 'published question gets independent cosmetic draft');
select is(nuet_api.admin_get_draft(current_setting('fixture.id')::uuid) #>> '{data,question,live_revision_id}',
  current_setting('fixture.first_release')::jsonb->>'revision_id', 'live revision stays fixed when editing draft');
select set_config('fixture.pub_review', (nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  4, 'Synthetic wording correction', semantic_change => false)->'data')::text, true) is not null as fixture_cosmetic;
select is(current_setting('fixture.pub_review')::jsonb #>> '{manifest,next_epoch}', '1', 'cosmetic review retains stable epoch');
select is(nuet_api.admin_publish((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 4, 'c7000000-0000-4000-8000-000000000005')
  #>> '{data,revision}', '5', 'cosmetic draft can publish a new immutable revision');
select is(nuet_api.admin_get_draft(current_setting('fixture.id')::uuid,
  (current_setting('fixture.first_release')::jsonb->>'revision_id')::uuid) #>> '{data,draft,prompt_blocks,0,data}',
  'Synthetic published prompt', 'historical release keeps exact prompt');

select is(nuet_api.admin_save_question_draft(current_setting('fixture.id')::uuid,
  current_setting('fixture.publication_draft')::jsonb || '{"correct_option_id":"c6000000-0000-4000-8000-000000000002"}',
  5, 'c7000000-0000-4000-8000-000000000006') #>> '{data,revision}', '6', 'new assessment draft can change answer key');
select is(nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid, 6, 'Synthetic review of changed key',
  semantic_change => false) #>> '{data,manifest,findings,0}', 'COSMETIC_CLASSIFICATION_MISMATCH', 'key change cannot retain epoch');

select set_config('fixture.pub_review', (nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  6, 'Synthetic archive', 'archive')->'data')::text, true) is not null as fixture_archive;
select is(nuet_api.admin_archive((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 6, 'c7000000-0000-4000-8000-000000000007')
  #>> '{data,status}', 'archived', 'reviewed archive changes eligibility');
select is(nuet_api.admin_get_draft(current_setting('fixture.id')::uuid) #>> '{data,question,draft_revision_id}',
  null, 'archive clears eligible draft pointer while retaining immutable versions');
select set_config('fixture.pub_review', (nuet_api.admin_review_publish('question', current_setting('fixture.id')::uuid,
  7, 'Synthetic restoration', 'restore')->'data')::text, true) is not null as fixture_restore;
select set_config('fixture.restore', (nuet_api.admin_restore((current_setting('fixture.pub_review')::jsonb->>'review_id')::uuid,
  current_setting('fixture.pub_review')::jsonb->>'manifest_hash', 7, 'c7000000-0000-4000-8000-000000000008')->'data')::text,
  true) is not null as fixture_restored;
select is(current_setting('fixture.restore')::jsonb->>'status', 'archived', 'restore only creates a new draft');
select is(current_setting('fixture.restore')::jsonb->>'bank_number',
  current_setting('fixture.first_release')::jsonb->>'bank_number', 'bank number survives archive and restoration');
select isnt(current_setting('fixture.restore')::jsonb->>'revision_id',
  current_setting('fixture.first_release')::jsonb->>'revision_id', 'restore appends independent revision');
select is(nuet_api.admin_save_question_draft(current_setting('fixture.id')::uuid,
  current_setting('fixture.publication_draft')::jsonb, 8, 'c7000000-0000-4000-8000-000000000009') #>> '{data,revision}',
  '9', 'restored draft is editable without republishing');

reset role;
select is((select count(*) from nuet_private.question_versions where question_id = current_setting('fixture.id')::uuid
  and immutable_at is not null and semantic_epoch = 1), 2::bigint, 'both historical releases preserve first-evidence epoch');
select is((select count(*) from nuet_private.audit_logs where resource_id = current_setting('fixture.id')::uuid
  and action in ('question.publish','question.archive','question.restore')), 4::bigint, 'successful reviewed actions are audited once');

update auth.mfa_amr_claims set created_at=now()-interval '45 minutes',updated_at=now()-interval '45 minutes'
  where session_id='c1000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,8,gen_random_uuid())#>>'{error,code}',
  'REVISION_CONFLICT','single Publish action rejects a stale revision');
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,9,'c7000000-0000-4000-8000-000000000010')
  #>>'{data,revision}','10','older verified MFA session publishes ordinary content without reason');
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,9,'c7000000-0000-4000-8000-000000000010')
  #>>'{data,revision}','10','one-click Publish retry returns the same receipt');
select is(nuet_api.admin_save_question_draft(current_setting('fixture.id')::uuid,
  current_setting('fixture.publication_draft')::jsonb||'{"license":"Changed external license"}',10,gen_random_uuid())
  #>>'{data,revision}','11','license change remains a new draft');
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,11,gen_random_uuid())#>>'{error,code}',
  'REASON_REQUIRED','sensitive license change cannot use the standard publication reason');
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,11,gen_random_uuid(),reason=>'Document changed rights')
  #>>'{error,code}','MFA_REQUIRED','sensitive revision requires recent MFA even when already signed in with MFA');
select is(nuet_api.admin_review_publish('question',current_setting('fixture.id')::uuid,11,'Sensitive archive','archive')
  #>>'{error,code}','MFA_REQUIRED','archive still requires recent MFA');
set local "request.jwt.claims" = '{"sub":"c0000000-0000-4000-8000-000000000002","session_id":"c1000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.publish_content('question',current_setting('fixture.id')::uuid,11,gen_random_uuid())
  #>>'{error,code}','PERMISSION_DENIED','editor cannot bypass publisher role through single action');
reset role;
select * from finish();
rollback;
