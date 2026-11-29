begin;
set local search_path = public, extensions;
select plan(12);

insert into auth.users (id, email, email_confirmed_at)
values
  ('11000000-0000-4000-8000-000000000001', 'owner-a@example.invalid', now()),
  ('11000000-0000-4000-8000-000000000002', 'student-b@example.invalid', now());
insert into auth.sessions (id, user_id, aal)
values
  ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'aal2'),
  ('21000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', 'aal1');
insert into auth.mfa_amr_claims (id, session_id, authentication_method, created_at, updated_at)
values
  ('22000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000001', 'totp', now() - interval '11 minutes', now() - interval '11 minutes'),
  ('22000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002', 'password', now(), now());
insert into nuet_private.accounts(id) select id from auth.users where email in ('owner-a@example.invalid', 'student-b@example.invalid');
insert into nuet_private.user_roles(account_id, role) values ('11000000-0000-4000-8000-000000000001', 'owner');

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11000000-0000-4000-8000-000000000001","session_id":"21000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2","amr":[{"method":"totp","timestamp":1795888000}]}';
select is(nuet_api.admin_grant_access('11000000-0000-4000-8000-000000000002', now() + interval '1 hour',
  'local test', '31000000-0000-4000-8000-000000000001') #>> '{error,code}', 'MFA_REQUIRED', 'stale AMR cannot grant access');
reset role;
update auth.mfa_amr_claims set updated_at = now() where id = '22000000-0000-4000-8000-000000000001';
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11000000-0000-4000-8000-000000000001","session_id":"21000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(nuet_api.admin_grant_access('11000000-0000-4000-8000-000000000002', now() + interval '1 hour',
  'local test', '31000000-0000-4000-8000-000000000001') #>> '{error,code}', 'MFA_REQUIRED', 'older AAL1 token is rejected');
set local "request.jwt.claims" = '{"sub":"11000000-0000-4000-8000-000000000001","session_id":"21000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_grant_access('11000000-0000-4000-8000-000000000002', now() + interval '1 hour',
  'local test', '31000000-0000-4000-8000-000000000001') ->> 'ok', 'true', 'recent server-side OTP proof authorizes an owner');
select is(nuet_api.admin_grant_access('11000000-0000-4000-8000-000000000002', now() + interval '1 hour',
  'local test', '31000000-0000-4000-8000-000000000001') ->> 'ok', 'true', 'manual grant replay is idempotent');
select is(nuet_api.admin_assign_role('11000000-0000-4000-8000-000000000001', 'owner', false,
  'local test', 1, '31000000-0000-4000-8000-000000000002') #>> '{error,code}', 'PERMISSION_DENIED', 'last active owner cannot be removed');
select is(nuet_api.admin_assign_role('11000000-0000-4000-8000-000000000002', 'editor', true,
  'local test', 1, '31000000-0000-4000-8000-000000000003') #>> '{data,revision}', '2', 'role assignment bumps the target revision');

set local "request.jwt.claims" = '{"sub":"11000000-0000-4000-8000-000000000002","session_id":"21000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_access() #>> '{data,plan}', 'premium', 'recipient sees only the server grant');
select is(nuet_api.admin_grant_access('11000000-0000-4000-8000-000000000002', now() + interval '1 hour',
  'local test', '31000000-0000-4000-8000-000000000004') #>> '{error,code}', 'PERMISSION_DENIED', 'an editor cannot grant access');
select is(nuet_api.get_job_status('32000000-0000-4000-8000-000000000001') #>> '{error,code}', 'NOT_FOUND', 'unknown retention job does not expose data');
select is(nuet_api.request_delete('31000000-0000-4000-8000-000000000005', true) #>> '{data,status}', 'pending',
  'only a recently authenticated student can request deletion');
select is(nuet_api.get_access() #>> '{error,code}', 'ACCOUNT_SUSPENDED', 'a pending deletion blocks further protected access');

reset role;
select is((
  select array_agg(action order by action)
  from nuet_private.audit_logs
  where actor_id in ('11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002')
), array['assign_role', 'manual_grant', 'request_deletion'], 'fixture grant, role change and retention request are audited once each');
select * from finish();
rollback;
