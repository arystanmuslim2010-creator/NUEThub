begin;
set local search_path=public,extensions;
select plan(32);

insert into auth.users(id,email,email_confirmed_at)
select ('da000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  't13-support-'||n||'@example.invalid',now() from generate_series(1,4) n;
insert into nuet_private.accounts(id) select id from auth.users where email like 't13-support-%@example.invalid';
insert into nuet_private.profiles(account_id,display_name)
  select id,case when email='t13-support-3@example.invalid' then 'T13 Guide' else 'T13 Account' end
  from auth.users where email like 't13-support-%@example.invalid';
insert into nuet_private.user_roles(account_id,role) values
  ('da000000-0000-4000-8000-000000000001','owner'),('da000000-0000-4000-8000-000000000002','admin'),
  ('da000000-0000-4000-8000-000000000003','student'),('da000000-0000-4000-8000-000000000004','editor');
insert into auth.sessions(id,user_id,aal)
select ('db000000-0000-4000-8000-'||right(id::text,12))::uuid,id,'aal2'
from auth.users where email like 't13-support-%@example.invalid';
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
select gen_random_uuid(),id,'totp',now()-interval '15 minutes',now()-interval '15 minutes' from auth.sessions
where id::text like 'db000000-0000-4000-8000-%';
insert into nuet_private.words(id) values ('dc000000-0000-4000-8000-000000000001');
insert into nuet_private.vocabulary_progress
  (account_id,word_id,semantic_epoch,last_context_correct,consecutive_due_successes,seen_count,due_at,last_review_at)
values ('da000000-0000-4000-8000-000000000003','dc000000-0000-4000-8000-000000000001',1,true,2,4,now()+interval '3 days',now());
insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
values ('da000000-0000-4000-8000-000000000003','manual','t13-expired-fixture','premium',now()-interval '2 days',now()-interval '1 day');

select ok(not has_function_privilege('anon','nuet_api.admin_students(text,text,text,uuid)','execute'),'anonymous cannot list');
select ok(not has_function_privilege('anon','nuet_api.admin_get_student(uuid,text)','execute'),'anonymous cannot read detail');
select ok(not has_column_privilege('authenticated','auth.users','email','select'),'email stays behind support RPC');
select ok(not has_column_privilege('nuet_staff_owner','auth.users','encrypted_password','select'),'support has no password grant');

set local role authenticated;
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000003","session_id":"db000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_students('Help')#>>'{error,code}','PERMISSION_DENIED','student cannot list');
select is(nuet_api.admin_get_student(auth.uid(),'Help')#>>'{error,code}','PERMISSION_DENIED','student role has no support access');
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000004","session_id":"db000000-0000-4000-8000-000000000004","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_students('Help')#>>'{error,code}','PERMISSION_DENIED','editor cannot list');

set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000002","session_id":"db000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_students('Help')#>>'{error,code}','SUPPORT_MFA_REQUIRED','admin needs verified session');
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000002","session_id":"db000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_students(' ')#>>'{error,code}','VALIDATION_ERROR','purpose is mandatory');
select is(nuet_api.admin_students('Help','T13 gUiDe','free')#>>'{data,items,0,email}','t13-support-3@example.invalid','search is case-insensitive and expired grant is Free');
select is(nuet_api.admin_students('Help','%')#>'{data,items}','[]'::jsonb,'search treats wildcard as literal');
select is(nuet_api.admin_students('Help','t13-support-','premium')#>'{data,items}','[]'::jsonb,'filter excludes Free and staff');
select is(nuet_api.admin_students('Help','t13-support-',null,'da000000-0000-4000-8000-000000000003')#>'{data,items}','[]'::jsonb,'cursor is exclusive');
select is(nuet_api.admin_get_student(auth.uid(),'Help')#>>'{error,code}','NOT_FOUND','staff records are excluded from support');
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>>'{data,progress,mastered}','1','older verified admin session may see curated progress');
select is(nuet_api.admin_grant_access('da000000-0000-4000-8000-000000000003',now()+interval '1 hour','Help',gen_random_uuid())
  #>>'{error,code}','PERMISSION_DENIED','admin cannot grant Premium');

set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000001","session_id":"db000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_grant_access('da000000-0000-4000-8000-000000000003',now()+interval '1 hour','Help',gen_random_uuid())
  #>>'{error,code}','MFA_REQUIRED','owner needs recent MFA for mutations');
reset role;
update auth.mfa_amr_claims set updated_at=now() where session_id='db000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('fixture.t13_grant',coalesce(nuet_api.admin_grant_access('da000000-0000-4000-8000-000000000003',
  now()+interval '1 hour','Guide practice support','dd000000-0000-4000-8000-000000000001')#>>'{data,grantId}',''),true) is not null;
select ok(current_setting('fixture.t13_grant')<>'','verified owner can grant');
select is(nuet_api.admin_students('Help','t13-support-','premium')#>>'{data,items,0,plan}','premium','filter uses live entitlement');
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>>'{data,manualGrants,0,id}',
  current_setting('fixture.t13_grant'),'only active manual grant is offered for revocation');
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000002","session_id":"db000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>'{data,manualGrants}','[]'::jsonb,'admin cannot read grant identifiers');
select is(nuet_api.admin_revoke_grant(current_setting('fixture.t13_grant')::uuid,'Help',gen_random_uuid())
  #>>'{error,code}','PERMISSION_DENIED','admin cannot revoke Premium');
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000001","session_id":"db000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_revoke_grant(current_setting('fixture.t13_grant')::uuid,'End support',gen_random_uuid())
  #>>'{data,revoked}','true','verified owner can revoke');
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>>'{data,plan}','free','revoked grant drops to Free');
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>>'{data,progress,mastered}','1','downgrade preserves training history');
reset role;
insert into nuet_private.entitlement_grants(id,account_id,source_type,source_ref,plan_code,valid_from,valid_until)
values ('dc100000-0000-4000-8000-000000000001','da000000-0000-4000-8000-000000000003','subscription',
  't13-test-subscription','premium',now()-interval '1 minute',now()+interval '1 day');
set local role authenticated;
select is(nuet_api.admin_students('Help','t13-support-','premium')#>>'{data,items,0,plan}','premium','filter sees subscription Premium');
select is(nuet_api.admin_revoke_grant('dc100000-0000-4000-8000-000000000001','Help',gen_random_uuid())
  #>>'{error,code}','NOT_FOUND','owner cannot revoke a subscription through manual support');
select is(nuet_api.admin_get_student('da000000-0000-4000-8000-000000000003','Help')#>'{data,manualGrants}',
  '[]'::jsonb,'subscription does not expose a manual grant ID');
reset role;
select is((select count(*)::integer from nuet_private.audit_logs
  where action='view_student' and resource_id='da000000-0000-4000-8000-000000000003' and reason='Help'),6,'support reads are audited');
select ok(not has_function_privilege('authenticated','nuet_private.support_email(uuid)','execute'),'email projection has no direct client grant');
insert into auth.users(id,email,email_confirmed_at)
select ('df000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'t13-paging-'||n||'@example.invalid',now()
from generate_series(1,26) n;
insert into nuet_private.accounts(id) select id from auth.users where email like 't13-paging-%@example.invalid';
insert into nuet_private.profiles(account_id,display_name)
  select id,'T13 paging' from auth.users where email like 't13-paging-%@example.invalid';
insert into nuet_private.user_roles(account_id,role) select id,'student' from auth.users where email like 't13-paging-%@example.invalid';
set local role authenticated;
select set_config('fixture.t13_page',(nuet_api.admin_students('Paging test','t13-paging-')->'data')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.t13_page')::jsonb->'items'),25,'directory responses are bounded');
select is((nuet_api.admin_students('Paging test','t13-paging-',null,
  (current_setting('fixture.t13_page')::jsonb->>'nextCursor')::uuid))#>>'{data,items,0,id}',
  'df000000-0000-4000-8000-000000000026','next page starts after the previous page');
select * from finish();
rollback;
