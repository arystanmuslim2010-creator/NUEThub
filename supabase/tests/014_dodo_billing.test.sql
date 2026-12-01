begin;
set local search_path=public,extensions;
select plan(61);

insert into auth.users(id,email,email_confirmed_at) values
 ('da100000-0000-4000-8000-000000000001','m6-billing-a@example.invalid',now()),
 ('da100000-0000-4000-8000-000000000002','m6-billing-b@example.invalid',now());
insert into nuet_private.accounts(id) select id from auth.users where email like 'm6-billing-%@example.invalid';
insert into nuet_private.profiles(account_id) select id from nuet_private.accounts where id::text like 'da100000-%';
insert into nuet_private.user_roles(account_id,role)
 select id,'student' from nuet_private.accounts where id::text like 'da100000-%';
insert into nuet_private.dodo_test_participants(account_id) values ('da100000-0000-4000-8000-000000000001');
insert into auth.sessions(id,user_id,aal) values
 ('db100000-0000-4000-8000-000000000001','da100000-0000-4000-8000-000000000001','aal1'),
 ('db100000-0000-4000-8000-000000000002','da100000-0000-4000-8000-000000000002','aal1');
create function pg_temp.actor() returns uuid language sql immutable
return 'da100000-0000-4000-8000-000000000001'::uuid;
create function pg_temp.apply_receipt(sequence integer, state text, payments jsonb, cancelled boolean default false)
returns jsonb language plpgsql as $$
declare receipt uuid; job jsonb;
begin
  receipt:=(nuet_api.dodo_enqueue_event('msg_local_'||sequence,repeat('d',64),'subscription.updated',
    now()-make_interval(secs=>sequence),'subscription','sub_m6localfixture')#>>'{data,receipt}')::uuid;
  job:=nuet_api.dodo_claim_events(receipt)#>'{data,0}';
  return nuet_api.dodo_apply_snapshot(receipt,(job->>'processing_token')::uuid,jsonb_build_object(
    'accountId',pg_temp.actor(),'checkoutId',current_setting('fixture.dodo_checkout'),'customer','cus_m6localfixture',
    'subscription','sub_m6localfixture','product','pdt_0Nszpl7eew4DAKOUbfZ3J','currency','KZT','state',state,
    'periodFrom',now()-interval '1 day','periodEnd',now()+interval '1 month','cancelScheduled',cancelled,'payments',payments));
end
$$;
create function pg_temp.pay(ref text, state text default 'succeeded', value integer default 500000,
  denom text default 'KZT', paid_until timestamptz default now()+interval '1 month', adjustments jsonb default '[]')
returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('id',ref,'state',state,'amount',value,'currency',denom,'createdAt',now(),
    'coveredFrom',now()-interval '1 day','coveredThrough',paid_until,'adjustments',adjustments))
$$;

grant execute on function pg_temp.actor(),pg_temp.apply_receipt(integer,text,jsonb,boolean),
  pg_temp.pay(text,text,integer,text,timestamptz,jsonb) to service_role,authenticated;

select ok(not has_function_privilege('anon','nuet_api.dodo_my_billing()','execute'),'anonymous cannot read billing');
select ok(not has_function_privilege('authenticated','nuet_api.dodo_reserve_checkout(uuid,uuid)','execute'),'learner cannot pass another actor to worker RPC');
select ok(not has_function_privilege('authenticated','nuet_api.dodo_apply_snapshot(uuid,uuid,jsonb)','execute'),'learner cannot claim Premium');
select ok(not has_table_privilege('authenticated','nuet_private.dodo_adjustments','select'),'no direct refund data access');
select ok(not has_table_privilege('service_role','nuet_private.dodo_test_participants','insert'),'allowlist is externally administered');

set local role service_role;
select is(nuet_api.dodo_reserve_checkout('da100000-0000-4000-8000-000000000002',gen_random_uuid())#>>'{error,code}',
  'PERMISSION_DENIED','TEST checkout restricted to explicitly allowed UUID');
select set_config('fixture.dodo_reserve',nuet_api.dodo_reserve_checkout(pg_temp.actor(),gen_random_uuid())::text,true);
select set_config('fixture.dodo_checkout',current_setting('fixture.dodo_reserve')::jsonb#>>'{data,id}',true);
select is(current_setting('fixture.dodo_reserve')::jsonb#>>'{data,create}','true','first request reserves creation');
select is(nuet_api.dodo_reserve_checkout(pg_temp.actor(),gen_random_uuid())#>>'{data,create}','false','concurrent intent does not create another checkout');
select is(nuet_api.dodo_checkout_result(current_setting('fixture.dodo_checkout')::uuid,'pending','cks_m6localfixture',
  'https://test.checkout.dodopayments.com/session/example')#>>'{data,state}','pending','persisted hosted session remains pending');
select is(nuet_api.dodo_enqueue_event('msg_integrity',repeat('b',64),'payment.succeeded',now(),'payment','pay_m6local')#>>'{data,duplicate}',
  'false','first verified event is durably queued');
select is(nuet_api.dodo_enqueue_event('msg_integrity',repeat('b',64),'payment.succeeded',now(),'payment','pay_m6local')#>>'{data,duplicate}',
  'true','identical delivery is a duplicate');
select is(nuet_api.dodo_enqueue_event('msg_integrity',repeat('c',64),'payment.succeeded',now(),'payment','pay_m6local')#>>'{error,code}',
  'IDEMPOTENCY_CONFLICT','different body on the same webhook ID is rejected');
select is(pg_temp.apply_receipt(1,'active',pg_temp.pay('pay_wrong','succeeded',499999))#>>'{data,state}',
  'quarantined','wrong amount quarantined');
select is(pg_temp.apply_receipt(2,'active',pg_temp.pay('pay_currency','succeeded',500000,'USD'))#>>'{data,state}',
  'quarantined','wrong currency quarantined');
reset role;
select is((select count(*) from nuet_private.entitlement_grants where source_type='dodo_test' and account_id=pg_temp.actor()),
  0::bigint,'checkout and mismatched payments grant no access');
set local role service_role;
select is(pg_temp.apply_receipt(3,'active',pg_temp.pay('pay_first'))#>>'{data,state}','applied','paid provider period grants access');
select is(nuet_api.dodo_reserve_checkout(pg_temp.actor(),gen_random_uuid())#>>'{error,code}','ACTIVE_SUBSCRIPTION','active subscription blocks duplicate purchase');
select is(pg_temp.apply_receipt(4,'on_hold',pg_temp.pay('pay_declined','failed'))#>>'{data,state}',
  'applied','delayed decline refreshes status');
reset role;
select is((select valid_until from nuet_private.entitlement_grants where account_id=pg_temp.actor() and source_type='dodo_test'),
  now()+interval '1 month','failed renewal preserves paid-through');
set local role service_role;
select is(pg_temp.apply_receipt(5,'active',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months'),true)#>>'{data,state}',
  'applied','successful renewal and scheduled cancellation reconcile');
reset role;
select is((select valid_until from nuet_private.entitlement_grants where account_id=pg_temp.actor() and source_type='dodo_test'),
  now()+interval '2 months','renewal extends to supplied provider boundary');
select ok((select cancel_at_period_end from nuet_private.subscriptions where account_id=pg_temp.actor() and provider='dodo_test'),
  'cancellation retains the new paid interval');

set local role authenticated;
set local "request.jwt.claims"='{"sub":"da100000-0000-4000-8000-000000000002","session_id":"db100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.dodo_my_billing()#>'{data,payments}','[]'::jsonb,'other learner sees no billing history');
select is(nuet_api.dodo_admin_billing(pg_temp.actor(),'support')#>>'{error,code}','PERMISSION_DENIED','learner cannot open staff billing');
select is(nuet_api.dodo_owner_action(pg_temp.actor(),'cancel')#>>'{error,code}','PERMISSION_DENIED','learner cannot schedule staff cancellation');
set local "request.jwt.claims"='{"sub":"da100000-0000-4000-8000-000000000001","session_id":"db100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_access()#>>'{data,plan}','premium','eligible Dodo entitlement enters existing Premium rules');
select is((nuet_api.get_access()#>>'{data,paidThrough}')::timestamptz,now()+interval '2 months',
  'existing access snapshot exposes the actual Dodo paid period');
reset role;
set local role service_role;
select is(pg_temp.apply_receipt(6,'active',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months',
  '[{"id":"ref_partial","kind":"refund","state":"succeeded","amount":100000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','partial refund retained');
select is(pg_temp.apply_receipt(7,'active',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months',
  '[{"id":"dis_case","kind":"dispute","state":"dispute_opened","amount":500000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','dispute updates corresponding payment');
reset role;
select is((select state from nuet_private.payment_records where external_ref='pay_renewal'),'disputed','disputed payment no longer covers its period');
select is((select valid_until from nuet_private.entitlement_grants where account_id=pg_temp.actor() and source_type='dodo_test'),
  now()+interval '1 month','independent valid paid period still covers learner');

set local role service_role;
select is(pg_temp.apply_receipt(8,'active',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months',
  '[{"id":"dis_case","kind":"dispute","state":"dispute_won","amount":500000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','a won dispute is reconciled');
reset role;
select is((select state from nuet_private.payment_records where external_ref='pay_renewal'),'captured','won dispute restores coverage');
select is((select refund_amount_minor from nuet_private.payment_records where external_ref='pay_renewal'),100000::bigint,
  'existing partial refund survives dispute resolution');
select is((nuet_private.current_plan(pg_temp.actor(),now()+interval '2 months')).code,'free','paid-through boundary is exclusive');
select is((nuet_private.current_plan(pg_temp.actor(),now()+interval '2 months'-interval '1 second')).code,'premium',
  'paid access is retained until the provider boundary');

set local role service_role;
select is(pg_temp.apply_receipt(9,'active',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months',
  '[{"id":"ref_failed","kind":"refund","state":"failed","amount":400000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','failed refund is reconciled without revoking access');
reset role;
select is((select refund_amount_minor from nuet_private.payment_records where external_ref='pay_renewal'),100000::bigint,
  'a failed refund does not increase the refunded amount');
set local role service_role;
select is(pg_temp.apply_receipt(10,'cancelled',pg_temp.pay('pay_renewal','succeeded',500000,'KZT',now()+interval '2 months',
  '[{"id":"ref_rest","kind":"refund","state":"succeeded","amount":400000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','refunds covering the full amount are reconciled');
reset role;
select is((select state from nuet_private.payment_records where external_ref='pay_renewal'),'refunded','fully refunded payment is excluded');
select is((nuet_private.current_plan(pg_temp.actor(),now()+interval '1 month')).code,'free','only the independent first payment retains access');
select is((nuet_private.dodo_billing_view(pg_temp.actor())#>>'{subscription,paidThrough}')::timestamptz,
  now()+interval '1 month','billing displays the remaining coverage after refunding a newer period');

set local role service_role;
select set_config('fixture.old_receipt',nuet_api.dodo_enqueue_event('msg_delayed',repeat('d',64),'subscription.active',
  now()-interval '1 hour','subscription','sub_m6localfixture')#>>'{data,receipt}',true);
select set_config('fixture.old_job',nuet_api.dodo_claim_events(current_setting('fixture.old_receipt')::uuid)::text,true);
select is(nuet_api.dodo_apply_snapshot(current_setting('fixture.old_receipt')::uuid,gen_random_uuid(),'{}')#>>'{error,code}',
  'REVISION_CONFLICT','unrelated worker token cannot write a queued event');
reset role;
update nuet_private.billing_events set lease_until=clock_timestamp()+interval '1 minute'
where id=current_setting('fixture.old_receipt')::uuid;
set local role service_role;
select is(nuet_api.dodo_apply_snapshot(current_setting('fixture.old_receipt')::uuid,
  (current_setting('fixture.old_job')::jsonb#>>'{data,0,processing_token}')::uuid,jsonb_build_object(
    'accountId',pg_temp.actor(),'checkoutId',current_setting('fixture.dodo_checkout'),'customer','cus_m6localfixture',
    'subscription','sub_m6localfixture','product','pdt_0Nszpl7eew4DAKOUbfZ3J','currency','KZT','state','active',
    'periodFrom',now()-interval '1 day','periodEnd',now()+interval '2 months','cancelScheduled',false,'payments',pg_temp.pay('pay_renewal')
  ))#>>'{data,state}','ignored','late snapshot cannot overwrite a more recent reconciliation');
reset role;
select is((select state from nuet_private.payment_records where external_ref='pay_renewal'),'refunded','late event preserves refunded status');
select is((select provider_state from nuet_private.subscriptions where account_id=pg_temp.actor() and provider='dodo_test'),
  'cancelled','late event preserves cancelled subscription');

select ok(not has_function_privilege('authenticated','nuet_api.dodo_ignore_payment_authorization(uuid,uuid)','execute'),
  'learner cannot hide a billing event');
insert into nuet_private.payment_records(account_id,provider,provider_payment_ref,external_ref,subscription_id,offer_id,
  amount_minor,currency,state,paid_at)
select p.account_id,'dodo_test',gen_random_uuid(),'pay_method_verification',p.subscription_id,p.offer_id,
  0,p.currency,'mismatch',now() from nuet_private.payment_records p where p.external_ref='pay_first';
set local role service_role;
select set_config('fixture.card_receipt',nuet_api.dodo_enqueue_event('msg_card_verify',repeat('a',64),'payment.succeeded',
  now(),'payment','pay_method_verification')#>>'{data,receipt}',true);
select set_config('fixture.card_job',nuet_api.dodo_claim_events(current_setting('fixture.card_receipt')::uuid)::text,true);
select is(nuet_api.dodo_ignore_payment_authorization(current_setting('fixture.card_receipt')::uuid,gen_random_uuid())#>>'{error,code}',
  'REVISION_CONFLICT','an unleased worker cannot finish a card authorization receipt');
select is(nuet_api.dodo_ignore_payment_authorization(current_setting('fixture.card_receipt')::uuid,
  (current_setting('fixture.card_job')::jsonb#>>'{data,0,processing_token}')::uuid)#>>'{data,state}',
  'ignored','verified card authorization closes its receipt without a sale');
select set_config('fixture.sub_receipt',nuet_api.dodo_enqueue_event('msg_sub_verify',repeat('a',64),'subscription.updated',
  now(),'subscription','sub_m6localfixture')#>>'{data,receipt}',true);
select set_config('fixture.sub_job',nuet_api.dodo_claim_events(current_setting('fixture.sub_receipt')::uuid)::text,true);
select is(nuet_api.dodo_ignore_payment_authorization(current_setting('fixture.sub_receipt')::uuid,
  (current_setting('fixture.sub_job')::jsonb#>>'{data,0,processing_token}')::uuid)#>>'{error,code}',
  'REVISION_CONFLICT','a subscription event cannot be skipped as a card authorization');
reset role;
select is((select state from nuet_private.payment_records where external_ref='pay_method_verification'),
  'authorization','an existing verification is reclassified without deleting the record');
select is((nuet_private.current_plan(pg_temp.actor(),now())).code,'premium','card verification preserves paid access');
set local role authenticated;
set local "request.jwt.claims"='{"sub":"da100000-0000-4000-8000-000000000001","session_id":"db100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select ok(not exists(select 1 from jsonb_array_elements(nuet_api.dodo_my_billing()#>'{data,payments}') r
  where r->>'external_ref'='pay_method_verification'),'learner payment history excludes card verification records');
reset role;
set local role service_role;
select is(pg_temp.apply_receipt(11,'cancelled',pg_temp.pay('pay_first','succeeded',500000,'KZT',now()+interval '1 month',
  '[{"id":"dis_first","kind":"dispute","state":"dispute_opened","amount":500000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','open dispute is applied to the last covering payment');
reset role;
select is((nuet_private.current_plan(pg_temp.actor(),clock_timestamp())).code,'free','only paid coverage is suspended during a dispute');
set local role service_role;
select is(pg_temp.apply_receipt(12,'cancelled',pg_temp.pay('pay_first','succeeded',500000,'KZT',now()+interval '1 month',
  '[{"id":"dis_first","kind":"dispute","state":"dispute_challenged","amount":500000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','challenge updates the same dispute');
reset role;
select is((nuet_private.current_plan(pg_temp.actor(),clock_timestamp())).code,'free','challenge alone does not restore paid coverage');
set local role service_role;
select is(pg_temp.apply_receipt(13,'cancelled',pg_temp.pay('pay_first','succeeded',500000,'KZT',now()+interval '1 month',
  '[{"id":"dis_first","kind":"dispute","state":"dispute_lost","amount":500000,"currency":"KZT"}]'))#>>'{data,state}',
  'applied','lost dispute reaches terminal status');
reset role;
select is((select count(*) from nuet_private.dodo_adjustments where external_ref='dis_first'),1::bigint,
  'open, challenge and loss update one dispute ledger entry');
select is((select state from nuet_private.payment_records where external_ref='pay_first'),'disputed',
  'lost dispute keeps the payment excluded');
select is((nuet_private.current_plan(pg_temp.actor(),clock_timestamp())).code,'free','lost dispute does not restore paid coverage');

select * from finish();
rollback;
