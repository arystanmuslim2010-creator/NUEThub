begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(20);

insert into auth.users(id,email,email_confirmed_at) values
  ('da160000-0000-4000-8000-000000000001','archive-owner@example.invalid',now()),
  ('da160000-0000-4000-8000-000000000002','archive-admin@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('da161000-0000-4000-8000-000000000001','da160000-0000-4000-8000-000000000001','aal2'),
  ('da161000-0000-4000-8000-000000000002','da160000-0000-4000-8000-000000000002','aal2');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values
  ('da162000-0000-4000-8000-000000000001','da161000-0000-4000-8000-000000000001','totp',now(),now()),
  ('da162000-0000-4000-8000-000000000002','da161000-0000-4000-8000-000000000002','totp',now(),now());
insert into nuet_private.accounts(id) values
  ('da160000-0000-4000-8000-000000000001'),('da160000-0000-4000-8000-000000000002');
insert into nuet_private.user_roles(account_id,role) values
  ('da160000-0000-4000-8000-000000000001','owner'),('da160000-0000-4000-8000-000000000002','admin');
insert into nuet_private.words(id) values ('da163000-0000-4000-8000-000000000001');
insert into nuet_private.word_versions(id,word_id,version_no,semantic_epoch,term,definition,translation,examples,
  level,access_tier,source,license,rights_confirmed,created_by) values
  ('da164000-0000-4000-8000-000000000001','da163000-0000-4000-8000-000000000001',1,1,'Fixture term','Definition','Translation',
   '[{"type":"text","data":"Example"}]','easy','free','Test','Synthetic',true,'da160000-0000-4000-8000-000000000001');
insert into nuet_private.word_context_items(id,word_version_id,position,prompt_blocks,options) values
  ('da165000-0000-4000-8000-000000000001','da164000-0000-4000-8000-000000000001',0,'[{"type":"text","data":"Prompt"}]',
   '[{"id":"da166000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"Right"}]},
     {"id":"da166000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"Other"}]}]');
insert into nuet_private.word_context_keys(context_item_id,correct_option_id,explanation) values
  ('da165000-0000-4000-8000-000000000001','da166000-0000-4000-8000-000000000001','[{"type":"text","data":"Explanation"}]');
update nuet_private.word_versions set immutable_at=clock_timestamp() where id='da164000-0000-4000-8000-000000000001';
update nuet_private.words set status='archived',live_version_id='da164000-0000-4000-8000-000000000001'
  where id='da163000-0000-4000-8000-000000000001';

select ok(not has_function_privilege('anon','nuet_api.admin_publish_free_policy(integer,jsonb,text,uuid)','EXECUTE'),'anonymous cannot change policy');
select ok(not has_function_privilege('anon','nuet_api.admin_change_archive_draft(text,uuid,bigint,text,text,uuid)','EXECUTE'),
  'anonymous cannot restore drafts');
select ok(not has_column_privilege('authenticated','nuet_private.plan_versions','active_to','UPDATE'),'no direct policy writes');
set local role authenticated;
set local "request.jwt.claims"='{"sub":"da160000-0000-4000-8000-000000000002","session_id":"da161000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_publish_free_policy(1,'{}','Synthetic reason',gen_random_uuid()) #>> '{error,code}',
  'PERMISSION_DENIED','admin cannot publish plan versions');
set local "request.jwt.claims"='{"sub":"da160000-0000-4000-8000-000000000001","session_id":"da161000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_publish_free_policy(1,'{}','Synthetic reason',gen_random_uuid()) #>> '{error,code}','MFA_REQUIRED','owner needs recent MFA');
select is(nuet_api.admin_change_archive_draft('vocab','da163000-0000-4000-8000-000000000001',1,'restore','Synthetic reason',
  gen_random_uuid()) #>> '{error,code}','MFA_REQUIRED','restore needs recent MFA');
set local "request.jwt.claims"='{"sub":"da160000-0000-4000-8000-000000000001","session_id":"da161000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_publish_free_policy(1,'{"bank":3,"adaptiveSessions":1,"adaptiveItems":6,"vocabSessions":1,"mockAttempts":1}',
  'Synthetic reason',gen_random_uuid()) #>> '{error,code}','VALIDATION_ERROR','adaptive items fit the shared budget');
select is(nuet_api.admin_publish_free_policy(1,'{"bank":11,"adaptiveSessions":1,"adaptiveItems":6,"vocabSessions":1,"mockAttempts":1}',
  'Synthetic reason','da167000-0000-4000-8000-000000000001') #>> '{data,version}','2','owner creates a new effective version');
select is(nuet_api.admin_publish_free_policy(1,'{"bank":11,"adaptiveSessions":1,"adaptiveItems":6,"vocabSessions":1,"mockAttempts":1}',
  'Synthetic reason','da167000-0000-4000-8000-000000000001') #>> '{data,version}','2','replay returns the original version');
select is(nuet_api.admin_publish_free_policy(1,'{"bank":12,"adaptiveSessions":1,"adaptiveItems":6,"vocabSessions":1,"mockAttempts":1}',
  'Synthetic reason',gen_random_uuid()) #>> '{error,code}','REVISION_CONFLICT','stale plan version is rejected');
select is(nuet_api.admin_change_archive_draft('vocab','da163000-0000-4000-8000-000000000001',1,'restore','Synthetic reason',
  'da167000-0000-4000-8000-000000000002') #>> '{data,status}','draft','archive creates an unpublished draft');
select is(nuet_api.admin_change_archive_draft('vocab','da163000-0000-4000-8000-000000000001',1,'restore','Synthetic reason',
  'da167000-0000-4000-8000-000000000002') #>> '{data,revision}','2','restore is idempotent');
select is(nuet_api.admin_change_archive_draft('vocab','da163000-0000-4000-8000-000000000001',1,'restore','Synthetic reason',
  gen_random_uuid()) #>> '{error,code}','REVISION_CONFLICT','stale archive revision is rejected');
reset role;
select is((select count(*)::int from nuet_private.plan_versions where code='free'),2,'expired version retained for leases');
select is((select count(*)::int from nuet_private.plan_versions where code='premium'),1,'Premium never changes');
select is((select count(*)::int from nuet_private.word_context_items c join nuet_private.word_context_keys k on k.context_item_id=c.id
  join nuet_private.words w on w.draft_version_id=c.word_version_id where w.id='da163000-0000-4000-8000-000000000001'),
  1,'working draft retains the context item and answer privately');
select ok((select draft_version_id<>live_version_id and status='draft' from nuet_private.words
  where id='da163000-0000-4000-8000-000000000001'),'historical pointer stays immutable and unpublished');
set local role authenticated;
select is(nuet_api.admin_change_archive_draft('vocab','da163000-0000-4000-8000-000000000001',2,'discard','Synthetic reason',
  gen_random_uuid()) #>> '{data,status}','archived','discard returns the item to Archive');
reset role;
select ok((select draft_version_id is null and live_version_id='da164000-0000-4000-8000-000000000001' from nuet_private.words
  where id='da163000-0000-4000-8000-000000000001'),'discard retained the original published snapshot');
select is((select count(*)::int from nuet_private.audit_logs where actor_id='da160000-0000-4000-8000-000000000001'
  and action in ('policy.free_publish','archive.restore','archive.discard')),3,'each successful change has a private audit event');
select * from finish();
rollback;
