begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nuet_billing_owner') then
    create role nuet_billing_owner nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname = 'nuet_billing_owner'
    and (rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'NUET billing role has unexpected attributes';
  end if;
end
$$;
grant nuet_billing_owner to postgres;
grant usage on schema nuet_private to nuet_billing_owner;
grant usage, create on schema nuet_api to nuet_rpc_owner, nuet_billing_owner;
grant usage on schema nuet_api to service_role;

create table nuet_private.billing_offers (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  plan_code text not null check (plan_code = 'premium'),
  version integer not null check (version > 0),
  provider text not null,
  provider_price_ref text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor >= 0),
  billing_interval text not null check (billing_interval in ('month', 'year')),
  enabled boolean not null default false,
  effective_at timestamptz not null default statement_timestamp(),
  unique (code, version)
);

create table nuet_private.provider_customers (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  provider text not null,
  customer_ref text not null,
  created_at timestamptz not null default statement_timestamp(),
  primary key (account_id, provider),
  unique (provider, customer_ref)
);

create table nuet_private.checkout_attempts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  offer_id uuid not null references nuet_private.billing_offers(id) on delete restrict,
  offer_version integer not null,
  status text not null check (status in ('pending', 'active', 'failed', 'expired')),
  provider_session_ref uuid not null default gen_random_uuid() unique,
  request_id uuid not null,
  expires_at timestamptz not null,
  unique (account_id, request_id)
);

create table nuet_private.subscriptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  provider text not null,
  provider_subscription_ref uuid not null,
  offer_id uuid not null references nuet_private.billing_offers(id) on delete restrict,
  provider_state text not null,
  normalized_state text not null check (normalized_state in ('active', 'past_due', 'revoked')),
  paid_from timestamptz not null,
  paid_through timestamptz not null check (paid_through > paid_from),
  cancel_at_period_end boolean not null default false,
  grace_until timestamptz,
  last_provider_event_at timestamptz not null,
  normalized_revision bigint not null check (normalized_revision > 0),
  unique (provider, provider_subscription_ref)
);
create index subscriptions_account_idx on nuet_private.subscriptions(account_id, paid_through desc);

create table nuet_private.billing_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_ref uuid not null,
  payload_hash bytea not null,
  provider_created_at timestamptz not null,
  received_at timestamptz not null default statement_timestamp(),
  type text not null,
  processing_state text not null check (processing_state in ('received', 'applied', 'ignored', 'quarantined')),
  applied_at timestamptz,
  sanitized_error_code text,
  payload_mismatch_at timestamptz,
  unique (provider, event_ref)
);

create table nuet_private.payment_records (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  provider text not null,
  provider_payment_ref uuid not null,
  subscription_id uuid not null references nuet_private.subscriptions(id) on delete restrict,
  offer_id uuid not null references nuet_private.billing_offers(id) on delete restrict,
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  state text not null check (state in ('captured', 'refunded')),
  paid_at timestamptz not null,
  refund_amount_minor bigint not null default 0 check (refund_amount_minor between 0 and amount_minor),
  unique (provider, provider_payment_ref)
);

alter table nuet_private.billing_offers enable row level security;
alter table nuet_private.provider_customers enable row level security;
alter table nuet_private.checkout_attempts enable row level security;
alter table nuet_private.subscriptions enable row level security;
alter table nuet_private.billing_events enable row level security;
alter table nuet_private.payment_records enable row level security;

create policy billing_offers_worker on nuet_private.billing_offers for select to nuet_billing_owner using (provider = 'test');
create policy billing_offers_public on nuet_private.billing_offers for select to nuet_rpc_owner using (provider <> 'test' and enabled);
create policy billing_active_accounts on nuet_private.accounts for select to nuet_billing_owner using (status = 'active');
create policy billing_raw_settings on nuet_private.platform_settings for select to nuet_billing_owner using (setting_key = 'test_billing_enabled' and status = 'active');
create policy billing_test_customers on nuet_private.provider_customers to nuet_billing_owner using (provider = 'test') with check (provider = 'test');
create policy billing_test_checkouts on nuet_private.checkout_attempts to nuet_billing_owner
  using (exists (select 1 from nuet_private.billing_offers o where o.id = checkout_attempts.offer_id and o.provider = 'test'))
  with check (exists (select 1 from nuet_private.billing_offers o where o.id = checkout_attempts.offer_id and o.provider = 'test'));
create policy billing_test_subscriptions on nuet_private.subscriptions to nuet_billing_owner using (provider = 'test') with check (provider = 'test');
create policy billing_test_events on nuet_private.billing_events to nuet_billing_owner using (provider = 'test') with check (provider = 'test');
create policy billing_test_payments on nuet_private.payment_records to nuet_billing_owner using (provider = 'test') with check (provider = 'test');
create policy billing_test_grants on nuet_private.entitlement_grants to nuet_billing_owner using (source_type = 'test') with check (source_type = 'test');
create policy rpc_own_checkout on nuet_private.checkout_attempts for select to nuet_rpc_owner using ((select auth.uid()) = account_id);

grant select on nuet_private.billing_offers, nuet_private.accounts, nuet_private.platform_settings to nuet_billing_owner;
grant select, insert on nuet_private.provider_customers to nuet_billing_owner;
grant select, insert, update on nuet_private.checkout_attempts, nuet_private.subscriptions,
  nuet_private.billing_events, nuet_private.payment_records, nuet_private.entitlement_grants to nuet_billing_owner;
grant select on nuet_private.billing_offers, nuet_private.checkout_attempts to nuet_rpc_owner;
grant execute on function nuet_private.success(jsonb,uuid), nuet_private.failure(text,uuid,jsonb) to nuet_billing_owner;

create function nuet_private.test_billing_enabled() returns boolean
language sql set search_path = '' as $$
  select coalesce((
    select value = 'true'::jsonb from nuet_private.platform_settings
    where setting_key = 'test_billing_enabled' and status = 'active' and effective_at <= clock_timestamp()
    order by version desc limit 1
  ), false)
$$;
revoke all on function nuet_private.test_billing_enabled() from public, anon, authenticated, service_role;
grant execute on function nuet_private.test_billing_enabled() to nuet_rpc_owner, nuet_billing_owner;

create or replace function nuet_private.current_plan(actor uuid, at_time timestamptz)
returns nuet_private.plan_versions language sql set search_path = '' as $$
  select p from nuet_private.plan_versions p
  where p.code = case when exists (
    select 1 from nuet_private.entitlement_grants e where e.account_id = actor and e.revoked_at is null
      and e.valid_from <= at_time and e.valid_until > at_time
      and (e.source_type <> 'test' or nuet_private.test_billing_enabled())
  ) then 'premium' else 'free' end
  and p.active_from <= at_time and (p.active_to is null or p.active_to > at_time)
  order by p.version desc limit 1
$$;

grant execute on function nuet_private.verified_actor() to nuet_billing_owner;

create function nuet_api.test_billing_offer() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid; offer jsonb;
begin
  actor := nuet_private.verified_actor();
  if not exists (select 1 from nuet_private.accounts where id = actor and status = 'active') then
    return nuet_private.failure('ACCOUNT_SUSPENDED');
  end if;
  if nuet_private.test_billing_enabled() then
    select jsonb_build_object('id', id, 'version', version, 'test', true) into offer
    from nuet_private.billing_offers where enabled and provider = 'test' and effective_at <= clock_timestamp()
    order by version desc, id limit 1;
  end if;
  return nuet_private.success(offer);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.public_offers(locale text default 'en') returns jsonb
language sql security definer set search_path = '' as $$
  select nuet_private.success(coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'version', version, 'currency', currency, 'amountMinor', amount_minor, 'interval', billing_interval
  ) order by code, version), '[]'::jsonb))
  from nuet_private.billing_offers where enabled and provider <> 'test' and effective_at <= clock_timestamp()
$$;

create function nuet_api.billing_status(checkout_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  attempt nuet_private.checkout_attempts;
begin
  actor := nuet_private.active_actor();
  select * into attempt from nuet_private.checkout_attempts
    where account_id = actor and (checkout_id is null or id = checkout_id) order by expires_at desc, id limit 1;
  if not found and checkout_id is not null then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object(
    'checkoutId', attempt.id, 'state', case when attempt.status = 'pending' and attempt.expires_at <= clock_timestamp()
      then 'expired' else attempt.status end, 'access', nuet_private.access_snapshot(actor)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

-- Service-role wrappers are invoked only by the environment-gated TEST Edge Function.
create function nuet_api.billing_test_checkout(actor uuid, offer uuid, expected_offer_version integer, request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  attempt nuet_private.checkout_attempts;
  offer_row nuet_private.billing_offers;
begin
  if not nuet_private.test_billing_enabled() then return nuet_private.failure('PAYMENT_NOT_CONFIGURED', request_id); end if;
  if request_id is null or actor is null or offer is null or expected_offer_version is null then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || actor::text, 0));
  if not exists (select 1 from nuet_private.accounts where id = actor and status = 'active') then
    return nuet_private.failure('ACCOUNT_SUSPENDED', request_id);
  end if;
  select * into attempt from nuet_private.checkout_attempts c
    where c.account_id = actor and c.request_id = billing_test_checkout.request_id;
  if found then
    if attempt.offer_id <> offer or attempt.offer_version <> expected_offer_version then
      return nuet_private.failure('IDEMPOTENCY_CONFLICT', request_id);
    end if;
  else
    select * into offer_row from nuet_private.billing_offers
      where id = offer and version = expected_offer_version and provider = 'test'
        and enabled and effective_at <= clock_timestamp();
    if not found then return nuet_private.failure('PAYMENT_NOT_CONFIGURED', request_id); end if;
    insert into nuet_private.provider_customers(account_id, provider, customer_ref)
      values (actor, 'test', 'test-' || actor::text) on conflict (account_id, provider) do nothing;
    insert into nuet_private.checkout_attempts(account_id, offer_id, offer_version, status, request_id, expires_at)
      values(actor, offer, expected_offer_version, 'pending', request_id, clock_timestamp() + interval '15 minutes')
      returning * into attempt;
  end if;
  return nuet_private.success(jsonb_build_object(
    'checkoutId', attempt.id, 'expiresAt', attempt.expires_at, 'state', attempt.status, 'test', true
  ), request_id);
end
$$;

create function nuet_api.billing_test_event(
  event_id uuid, event_hash text, session_ref uuid, offer_id uuid, customer_ref text,
  currency text, amount_minor bigint, revision bigint, occurred_at timestamptz,
  paid_from timestamptz, paid_through timestamptz, event_type text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  attempt nuet_private.checkout_attempts;
  offer_row nuet_private.billing_offers;
  event_row nuet_private.billing_events;
  subscription nuet_private.subscriptions;
  now_at timestamptz;
  incoming_digest bytea;
begin
  if not nuet_private.test_billing_enabled() then return nuet_private.failure('PAYMENT_NOT_CONFIGURED'); end if;
  if event_id is null or event_hash is null or event_hash !~ '^[0-9a-f]{64}$'
    or session_ref is null or offer_id is null or customer_ref is null or currency is null
    or amount_minor is null or revision is null or revision < 1
    or occurred_at is null or paid_from is null or paid_through is null or paid_through <= paid_from
    or event_type is null or event_type not in ('paid', 'failed', 'cancel_at_period_end', 'refund') then
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  incoming_digest := decode(event_hash, 'hex');
  perform pg_advisory_xact_lock(hashtextextended('nuet:test-event:' || event_id::text, 0));
  select * into event_row from nuet_private.billing_events where provider = 'test' and event_ref = event_id;
  if found then
    if event_row.payload_hash <> incoming_digest then
      update nuet_private.billing_events set payload_mismatch_at = clock_timestamp() where id = event_row.id;
      return nuet_private.failure('IDEMPOTENCY_CONFLICT');
    end if;
    return nuet_private.success(jsonb_build_object('state', event_row.processing_state, 'duplicate', true));
  end if;
  insert into nuet_private.billing_events(provider, event_ref, payload_hash, provider_created_at, type, processing_state)
    values ('test', event_id, incoming_digest, occurred_at, event_type, 'received') returning * into event_row;

  select * into attempt from nuet_private.checkout_attempts c where c.provider_session_ref = session_ref;
  if found then
    perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || attempt.account_id::text, 0));
    select * into attempt from nuet_private.checkout_attempts c where c.provider_session_ref = session_ref for update;
    select * into offer_row from nuet_private.billing_offers o where o.id = attempt.offer_id;
    select * into subscription from nuet_private.subscriptions
      where provider = 'test' and provider_subscription_ref = session_ref for update;
  end if;

  now_at := clock_timestamp();
  if attempt.id is null or offer_row.id is null or offer_row.id <> offer_id
    or offer_row.currency <> currency or offer_row.amount_minor <> amount_minor
    or not exists (select 1 from nuet_private.provider_customers c
      where c.account_id = attempt.account_id and c.provider = 'test' and c.customer_ref = billing_test_event.customer_ref)
    or not exists (select 1 from nuet_private.accounts where id = attempt.account_id and status = 'active')
    or occurred_at > now_at + interval '1 minute'
    or (subscription.id is null and occurred_at > attempt.expires_at) then
    update nuet_private.billing_events set processing_state = 'quarantined', sanitized_error_code = 'EVENT_ASSOCIATION'
      where id = event_row.id;
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  if subscription.normalized_revision >= revision or (subscription.id is null and event_type <> 'paid')
    or (event_type = 'paid' and (paid_through <= now_at or paid_from > now_at)) then
    update nuet_private.billing_events set processing_state = 'ignored' where id = event_row.id;
    return nuet_private.success(jsonb_build_object('state', 'ignored'));
  end if;

  if event_type = 'paid' then
    insert into nuet_private.subscriptions(account_id, provider, provider_subscription_ref, offer_id,
      provider_state, normalized_state, paid_from, paid_through, last_provider_event_at, normalized_revision)
    values (attempt.account_id, 'test', session_ref, offer_row.id, event_type, 'active',
      paid_from, paid_through, occurred_at, revision)
    on conflict (provider, provider_subscription_ref) do update set
      provider_state = excluded.provider_state, normalized_state = 'active',
      paid_from = excluded.paid_from, paid_through = greatest(subscriptions.paid_through, excluded.paid_through),
      last_provider_event_at = excluded.last_provider_event_at, normalized_revision = excluded.normalized_revision,
      cancel_at_period_end = false
    returning * into subscription;
    insert into nuet_private.payment_records(account_id, provider, provider_payment_ref, subscription_id,
      offer_id, amount_minor, currency, state, paid_at)
    values (attempt.account_id, 'test', event_id, subscription.id, offer_row.id,
      offer_row.amount_minor, offer_row.currency, 'captured', occurred_at);
    insert into nuet_private.entitlement_grants(account_id, source_type, source_ref, plan_code, valid_from, valid_until)
    values (attempt.account_id, 'test', subscription.id::text, 'premium', subscription.paid_from, subscription.paid_through)
    on conflict (source_type, source_ref) do update set valid_from = excluded.valid_from,
      valid_until = excluded.valid_until, revoked_at = null;
    update nuet_private.checkout_attempts set status = 'active' where id = attempt.id;
  else
    update nuet_private.subscriptions set
      provider_state = event_type,
      normalized_state = case event_type when 'refund' then 'revoked' when 'failed' then 'past_due' else normalized_state end,
      cancel_at_period_end = event_type = 'cancel_at_period_end' or cancel_at_period_end,
      last_provider_event_at = occurred_at, normalized_revision = revision
    where id = subscription.id;
    if event_type = 'refund' then
      update nuet_private.entitlement_grants set revoked_at = now_at
        where source_type = 'test' and source_ref = subscription.id::text;
      update nuet_private.checkout_attempts set status = 'failed' where id = attempt.id;
    end if;
  end if;

  update nuet_private.billing_events set processing_state = 'applied', applied_at = now_at where id = event_row.id;
  return nuet_private.success(jsonb_build_object('state', 'applied'));
end
$$;

alter function nuet_api.public_offers(text) owner to nuet_rpc_owner;
alter function nuet_api.test_billing_offer() owner to nuet_billing_owner;
alter function nuet_api.billing_status(uuid) owner to nuet_rpc_owner;
alter function nuet_api.billing_test_checkout(uuid,uuid,integer,uuid) owner to nuet_billing_owner;
alter function nuet_api.billing_test_event(uuid,text,uuid,uuid,text,text,bigint,bigint,timestamptz,timestamptz,timestamptz,text)
  owner to nuet_billing_owner;
revoke all on function nuet_api.test_billing_offer(), nuet_api.public_offers(text), nuet_api.billing_status(uuid),
  nuet_api.billing_test_checkout(uuid,uuid,integer,uuid),
  nuet_api.billing_test_event(uuid,text,uuid,uuid,text,text,bigint,bigint,timestamptz,timestamptz,timestamptz,text)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.public_offers(text) to anon, authenticated;
grant execute on function nuet_api.billing_status(uuid), nuet_api.test_billing_offer() to authenticated;
grant execute on function nuet_api.billing_test_checkout(uuid,uuid,integer,uuid),
  nuet_api.billing_test_event(uuid,text,uuid,uuid,text,text,bigint,bigint,timestamptz,timestamptz,timestamptz,text) to service_role;
revoke create on schema nuet_api from nuet_rpc_owner, nuet_billing_owner;

commit;
