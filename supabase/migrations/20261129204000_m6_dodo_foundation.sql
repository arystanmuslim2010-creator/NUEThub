begin;

create role nuet_dodo_owner nologin noinherit;
grant nuet_dodo_owner to postgres;
grant usage on schema nuet_private,nuet_api to nuet_dodo_owner;
grant execute on function nuet_private.success(jsonb,uuid),nuet_private.failure(text,uuid,jsonb),
  nuet_private.verified_actor(),nuet_private.active_actor(),nuet_private.current_session_mfa(uuid),
  nuet_private.recent_auth(boolean) to nuet_dodo_owner;
grant select on nuet_private.accounts,nuet_private.user_roles,nuet_private.billing_offers to nuet_dodo_owner;
grant select,insert on nuet_private.provider_customers to nuet_dodo_owner;
grant select,insert,update on nuet_private.checkout_attempts,nuet_private.subscriptions,nuet_private.payment_records,
  nuet_private.billing_events,nuet_private.entitlement_grants to nuet_dodo_owner;
create policy dodo_accounts_worker on nuet_private.accounts for select to nuet_dodo_owner using(true);
create policy dodo_roles_worker on nuet_private.user_roles for select to nuet_dodo_owner using(true);

-- Keep the isolated fixture driver and its historical UUID identifiers.
alter table nuet_private.checkout_attempts add column external_session_ref text,
  add column hosted_url text, add column dodo_test boolean not null default false,
  add column created_at timestamptz not null default statement_timestamp();
alter table nuet_private.checkout_attempts drop constraint checkout_attempts_status_check,
  add constraint checkout_attempts_status_check check (
    status in ('pending','active','failed','expired') or (dodo_test and status in ('creating','uncertain')));
create unique index dodo_checkout_external on nuet_private.checkout_attempts(external_session_ref) where dodo_test;
create unique index dodo_checkout_one_open on nuet_private.checkout_attempts(account_id)
  where dodo_test and status in ('creating','uncertain','pending');

alter table nuet_private.subscriptions add column external_ref text,
  add column next_billing_at timestamptz, add column snapshot_started_at timestamptz;
alter table nuet_private.subscriptions alter column paid_from drop not null, alter column paid_through drop not null,
  add constraint subscriptions_paid_pair check (
    (paid_from is not null and paid_through is not null and paid_through>paid_from)
    or (provider='dodo_test' and paid_from is null and paid_through is null)),
  add constraint subscriptions_dodo_ref check(provider<>'dodo_test' or external_ref is not null);
create unique index dodo_subscription_ref on nuet_private.subscriptions(external_ref) where provider='dodo_test';

alter table nuet_private.payment_records add column external_ref text,
  add column covered_from timestamptz, add column covered_through timestamptz;
alter table nuet_private.payment_records drop constraint payment_records_state_check,
  add constraint payment_records_state_check check (state in ('captured','refunded') or
    (provider='dodo_test' and state in ('failed','processing','cancelled','disputed','mismatch')));
create unique index dodo_payment_ref on nuet_private.payment_records(external_ref) where provider='dodo_test';

alter table nuet_private.billing_events add column external_ref text,
  add column resource_ref text, add column resource_kind text,
  add column tries integer not null default 0, add column retry_at timestamptz,
  add column processing_token uuid, add column lease_until timestamptz;
create unique index dodo_event_ref on nuet_private.billing_events(external_ref) where provider='dodo_test';
create index dodo_event_ready on nuet_private.billing_events(retry_at,received_at)
  where provider='dodo_test' and processing_state='received';

create table nuet_private.dodo_adjustments (
  external_ref text primary key,
  payment_id uuid not null references nuet_private.payment_records(id) on delete restrict,
  kind text not null check(kind in ('refund','dispute')),
  state text not null,
  amount_minor bigint not null check(amount_minor>=0),
  currency text not null check(currency='KZT'),
  observed_at timestamptz not null
);
create index dodo_adjustment_payment on nuet_private.dodo_adjustments(payment_id);

create table nuet_private.dodo_test_participants (
  account_id uuid primary key references nuet_private.accounts(id) on delete restrict,
  enabled boolean not null default true
);
alter table nuet_private.dodo_adjustments enable row level security;
alter table nuet_private.dodo_test_participants enable row level security;
create policy dodo_adjustment_worker on nuet_private.dodo_adjustments to nuet_dodo_owner using(true) with check(true);
grant select,insert,update on nuet_private.dodo_adjustments to nuet_dodo_owner;

create function nuet_private.dodo_test_allowed(actor uuid) returns boolean
language sql stable security definer set search_path=''
return exists(select 1 from nuet_private.dodo_test_participants p where p.account_id=actor and p.enabled);
revoke all on function nuet_private.dodo_test_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_private.dodo_test_allowed(uuid)
  to nuet_rpc_owner,nuet_dodo_owner,nuet_staff_owner;

alter table nuet_private.entitlement_grants drop constraint entitlement_grants_source_type_check,
  add constraint entitlement_grants_source_type_check check(source_type in ('subscription','manual','test','dodo_test'));
create policy dodo_grants_worker on nuet_private.entitlement_grants to nuet_dodo_owner
  using(source_type='dodo_test') with check(source_type='dodo_test');
create policy dodo_offers_worker on nuet_private.billing_offers for select to nuet_dodo_owner using(provider='dodo_test');
drop policy billing_offers_public on nuet_private.billing_offers;
create policy billing_offers_public on nuet_private.billing_offers for select to nuet_rpc_owner
  using(provider not in ('test','dodo_test') and enabled);
create policy dodo_customers_worker on nuet_private.provider_customers to nuet_dodo_owner
  using(provider='dodo_test') with check(provider='dodo_test');
create policy dodo_checkouts_worker on nuet_private.checkout_attempts to nuet_dodo_owner
  using(dodo_test) with check(dodo_test);
create policy dodo_subscriptions_worker on nuet_private.subscriptions to nuet_dodo_owner
  using(provider='dodo_test') with check(provider='dodo_test');
create policy dodo_events_worker on nuet_private.billing_events to nuet_dodo_owner
  using(provider='dodo_test') with check(provider='dodo_test');
create policy dodo_payments_worker on nuet_private.payment_records to nuet_dodo_owner
  using(provider='dodo_test') with check(provider='dodo_test');
grant insert on nuet_private.audit_logs to nuet_dodo_owner;
create policy dodo_billing_audit on nuet_private.audit_logs for insert to nuet_dodo_owner
  with check(resource_kind in ('dodo_test_subscription','dodo_test_checkout','dodo_test_event'));

create or replace function nuet_private.current_plan(actor uuid, at_time timestamptz)
returns nuet_private.plan_versions language sql set search_path='' as $$
  select p from nuet_private.plan_versions p
  where p.code=case when exists (
    select 1 from nuet_private.entitlement_grants e where e.account_id=actor and e.revoked_at is null
      and e.valid_from<=at_time and e.valid_until>at_time
      and case e.source_type
        when 'test' then nuet_private.test_billing_enabled()
        when 'dodo_test' then nuet_private.dodo_test_allowed(actor)
        else true end
  ) then 'premium' else 'free' end
  and p.active_from<=at_time and (p.active_to is null or p.active_to>at_time)
  order by p.version desc limit 1
$$;

insert into nuet_private.billing_offers(code,plan_code,version,provider,provider_price_ref,currency,amount_minor,billing_interval,enabled)
values('nuethub-dodo-test-monthly','premium',1,'dodo_test','pdt_0Nszpl7eew4DAKOUbfZ3J','KZT',500000,'month',true);

commit;
