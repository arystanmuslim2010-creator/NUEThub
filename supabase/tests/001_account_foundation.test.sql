begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to nuet_rpc_owner;
set local search_path = public, extensions;
select plan(34);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('10000000-0000-4000-8000-000000000001', 'account-a@example.invalid', now(), '{"role":"owner"}'),
  ('10000000-0000-4000-8000-000000000002', 'account-b@example.invalid', now(), '{}'),
  ('10000000-0000-4000-8000-000000000003', 'unverified@example.invalid', null, '{}'),
  ('10000000-0000-4000-8000-000000000004', 'staff@example.invalid', now(), '{}');

insert into auth.sessions (id, user_id)
values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004');

select ok(not has_function_privilege('anon', 'nuet_api.get_me()', 'EXECUTE'), 'anon cannot execute get_me');
select ok(not has_schema_privilege('authenticated', 'nuet_private', 'USAGE'), 'private schema has no authenticated USAGE');
select ok(not has_table_privilege('authenticated', 'nuet_private.user_roles', 'INSERT'), 'authenticated cannot insert roles');
select ok(not has_table_privilege('authenticated', 'nuet_private.accounts', 'UPDATE'), 'authenticated cannot update status');
select ok(not has_table_privilege('nuet_rpc_owner', 'nuet_private.user_roles', 'UPDATE'), 'account RPC role cannot update existing roles');

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000003","session_id":"20000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000003') #>> '{error,code}',
  'EMAIL_UNVERIFIED', 'an unconfirmed account is rejected even with a session claim');
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated","user_metadata":{"role":"owner"}}';
select is(nuet_api.get_me() #>> '{error,code}', 'UNAUTHENTICATED', 'a profile requires bootstrap');
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000001') #> '{data,roles}',
  '["student"]'::jsonb, 'only the student role is provisioned');
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000001') #>> '{data,profile,revision}',
  '1', 'bootstrap replays without changing the profile');
select is(nuet_api.get_me() #>> '{data,id}', '10000000-0000-4000-8000-000000000001', 'A can read only their account');
select is(nuet_api.update_profile('{"role":"owner"}', 1, '31000000-0000-4000-8000-000000000010') #>> '{error,code}',
  'VALIDATION_ERROR', 'role is outside the profile patch allowlist');
select is(nuet_api.update_profile('{"display_name":" Learner A ","dark_theme":true}', 1, '31000000-0000-4000-8000-000000000011') #>> '{data,profile,display_name}',
  'Learner A', 'profile patch uses real owned data');
select is(nuet_api.update_profile('{"dark_theme":true,"display_name":" Learner A "}', 1, '31000000-0000-4000-8000-000000000011') #>> '{data,profile,revision}',
  '2', 'retry with identical logical payload does not increment the revision');
select is(nuet_api.update_profile('{"display_name":"Overwritten"}', 1, '31000000-0000-4000-8000-000000000011') #>> '{error,code}',
  'IDEMPOTENCY_CONFLICT', 'request id cannot authorize a changed payload');
select is(nuet_api.update_profile('{"timezone":"Mars/Olympus"}', 2, '31000000-0000-4000-8000-000000000013') #>> '{error,code}',
  'VALIDATION_ERROR','changed time zone is still checked against the server registry');
select is(nuet_api.update_profile('{"daily_goal":24}', 1, '31000000-0000-4000-8000-000000000012') #>> '{error,code}',
  'REVISION_CONFLICT', 'stale clients cannot overwrite a newer profile');
select is(nuet_api.set_adaptive(true, '31000000-0000-4000-8000-000000000013', 1) #>> '{data,settings,adaptive_enabled}',
  'true', 'adaptive setting is an independent versioned update');
select is(nuet_api.get_access() #>> '{data,plan}', 'free', 'free is resolved from the server');
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000002') #>> '{error,code}',
  'UNAUTHENTICATED', 'B cannot bootstrap using an unrelated session');
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000002') #>> '{data,id}',
  '10000000-0000-4000-8000-000000000002', 'B has a different profile');
select is(nuet_api.get_me() #>> '{data,profile,display_name}', '', 'B cannot read profile fields set by A');

reset role;
insert into nuet_private.entitlement_grants(account_id, source_type, source_ref, plan_code, valid_from, valid_until)
values ('10000000-0000-4000-8000-000000000002','manual','test-run','premium', now() - interval '1 day', now() + interval '1 minute');
set local role authenticated;
select is(nuet_api.get_access() #>> '{data,plan}', 'premium', 'a valid server grant gives premium access');
reset role;
update nuet_private.entitlement_grants set valid_until = now() - interval '1 second' where source_ref = 'test-run';
set local role authenticated;
select is(nuet_api.get_access() #>> '{data,plan}', 'free', 'expired grant changes access without re-login');

set local role nuet_rpc_owner;
select is(nuet_private.reserve_quota('mock', array['40000000-0000-4000-8000-000000000001']::uuid[], null), 1,
  'one lifetime preview is reserved');
select is(nuet_private.reserve_quota('mock', array['40000000-0000-4000-8000-000000000001']::uuid[], null), 1,
  'replay does not consume a second preview');
select throws_ok($$select nuet_private.reserve_quota('mock', array['40000000-0000-4000-8000-000000000002']::uuid[], null)$$,
  'NX001', 'QUOTA_EXCEEDED', 'a second preview is denied');
select throws_ok($$select nuet_private.reserve_quota('custom_mock', array[gen_random_uuid()], null)$$,
  'NX001', 'PLAN_REQUIRED', 'custom mocks are disabled for free users');
select is(nuet_private.quota_bucket('daily', '2026-11-28 19:00:00+00', 'Asia/Almaty'), '2026-11-29',
  'daily counter uses the configured service day boundary');
select is(nuet_private.quota_bucket('lifetime', now(), 'Asia/Almaty'), 'lifetime', 'lifetime counter never rolls over');

reset role;
select is((select count(*) from nuet_private.user_roles
  where account_id = '10000000-0000-4000-8000-000000000001'), 1::bigint, 'one role exists after duplicate bootstrap');
select is((select count(*) from nuet_private.accounts
  where id = '10000000-0000-4000-8000-000000000003'), 0::bigint, 'no rows were created for the unconfirmed account');
insert into nuet_private.accounts(id) values ('10000000-0000-4000-8000-000000000004');
insert into nuet_private.user_roles(account_id, role) values ('10000000-0000-4000-8000-000000000004', 'editor');
update nuet_private.accounts set status = 'suspended' where id = '10000000-0000-4000-8000-000000000001';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(nuet_api.get_me() #>> '{error,code}', 'ACCOUNT_SUSPENDED', 'an active Auth session cannot override suspension');
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000001') #>> '{error,code}',
  'ACCOUNT_SUSPENDED', 'a retry cannot override suspension');
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000004","session_id":"20000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(nuet_api.account_bootstrap('30000000-0000-4000-8000-000000000004') #> '{data,roles}',
  '["editor", "student"]'::jsonb, 'verified staff can read their server-assigned role');

reset role;
select * from finish();
rollback;
