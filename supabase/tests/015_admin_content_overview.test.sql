begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(23);

insert into auth.users(id,email,email_confirmed_at) values
  ('da150000-0000-4000-8000-000000000001','studio-editor@example.invalid',now()),
  ('da150000-0000-4000-8000-000000000002','studio-student@example.invalid',now()),
  ('da150000-0000-4000-8000-000000000003','studio-admin@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('da151000-0000-4000-8000-000000000001','da150000-0000-4000-8000-000000000001','aal1'),
  ('da151000-0000-4000-8000-000000000002','da150000-0000-4000-8000-000000000002','aal1'),
  ('da151000-0000-4000-8000-000000000003','da150000-0000-4000-8000-000000000003','aal2');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values
  ('da152000-0000-4000-8000-000000000003','da151000-0000-4000-8000-000000000003','totp',now(),now());
insert into nuet_private.accounts(id)
  select id from auth.users where id in ('da150000-0000-4000-8000-000000000001',
    'da150000-0000-4000-8000-000000000002','da150000-0000-4000-8000-000000000003');
insert into nuet_private.user_roles(account_id,role) values
  ('da150000-0000-4000-8000-000000000001','editor'),
  ('da150000-0000-4000-8000-000000000002','student'),
  ('da150000-0000-4000-8000-000000000003','admin');
insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
  values ('da150000-0000-4000-8000-000000000002','manual','studio-summary-fixture','premium',now(),now()+interval '1 hour');
insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id,reason)
values
  ('da150000-0000-4000-8000-000000000003','account','word.synthetic_review','word',
    'da153000-0000-4000-8000-000000000001','Private editorial reason'),
  ('da150000-0000-4000-8000-000000000003','account','account.synthetic_review','account',
    'da153000-0000-4000-8000-000000000002','Private support reason');

select ok(not has_function_privilege('anon','nuet_api.admin_content_overview()','EXECUTE'), 'anon cannot call studio');
select ok(not has_function_privilege('anon','nuet_api.admin_catalog_archive(text,text,uuid)','EXECUTE'), 'anon cannot call archive');
select ok(not has_function_privilege('anon','nuet_api.admin_access_policy()','EXECUTE'), 'anon cannot see the policy');
select ok(not has_function_privilege('anon','nuet_api.admin_content_activity()','EXECUTE'), 'anon cannot see activity');
select ok(not has_function_privilege('anon','nuet_api.admin_student_summary()','EXECUTE'), 'anon cannot read student aggregates');
set local role authenticated;
set local "request.jwt.claims"='{"sub":"da150000-0000-4000-8000-000000000002","session_id":"da151000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_content_overview() #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot read the catalogue overview');
select is(nuet_api.admin_catalog_archive('vocab') #>> '{error,code}', 'PERMISSION_DENIED', 'student cannot read the archive');
set local "request.jwt.claims"='{"sub":"da150000-0000-4000-8000-000000000001","session_id":"da151000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_content_overview() ->> 'ok', 'true', 'editor can load the catalogue overview');
select is(nuet_api.admin_content_overview() #> '{data,open_reports}', 'null'::jsonb, 'editor sees no report count');
select is(nuet_api.admin_catalog_archive('path') ->> 'ok', 'true', 'editor can read archived stages');
select is(nuet_api.admin_access_policy() #>> '{error,code}', 'PERMISSION_DENIED', 'editor cannot read plan policy');
select is(nuet_api.admin_content_activity() #>> '{error,code}', 'PERMISSION_DENIED', 'editor cannot read cross-staff activity');
select is(nuet_api.admin_student_summary() #>> '{error,code}', 'PERMISSION_DENIED', 'editor cannot read student aggregates');
set local "request.jwt.claims"='{"sub":"da150000-0000-4000-8000-000000000003","session_id":"da151000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_content_overview() #> '{data,open_reports}', 'null'::jsonb, 'administrator needs recent MFA for report count');
select is(nuet_api.admin_access_policy() #>> '{error,code}', 'MFA_REQUIRED', 'administrator needs recent MFA for policy');
select is(nuet_api.admin_content_activity() #>> '{error,code}', 'MFA_REQUIRED', 'administrator needs recent MFA for activity');
select is(nuet_api.admin_student_summary() #>> '{error,code}', 'SUPPORT_MFA_REQUIRED', 'student aggregates require support MFA');
set local "request.jwt.claims"='{"sub":"da150000-0000-4000-8000-000000000003","session_id":"da151000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}';
select is(jsonb_typeof(nuet_api.admin_content_overview() #> '{data,open_reports}'), 'number', 'recently verified admin can read aggregate');
select is(jsonb_typeof(nuet_api.admin_content_overview() #> '{data,published,vocab}'), 'number', 'catalogue exposes counts');
select is(nuet_api.admin_access_policy() #>> '{data,0,plan}', 'free', 'recently verified administrator sees the current Free policy');
select ok((nuet_api.admin_content_activity() -> 'data') @> '[{"action":"word.synthetic_review"}]'::jsonb,
  'recently verified administrator sees editorial activity');
select ok(not (nuet_api.admin_content_activity() -> 'data')::text like '%Private%'
  and not (nuet_api.admin_content_activity() -> 'data') @> '[{"action":"account.synthetic_review"}]'::jsonb,
  'editorial activity excludes support and free-text reasons');
select ok((nuet_api.admin_student_summary() #>> '{data,premium}')::integer > 0 and
  (nuet_api.admin_student_summary() -> 'data') - 'total' - 'premium' = '{}'::jsonb, 'summary returns only student and Premium totals');

select * from finish();
rollback;
