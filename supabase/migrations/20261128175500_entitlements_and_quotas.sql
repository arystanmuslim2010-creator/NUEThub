begin;

grant create on schema nuet_api to nuet_rpc_owner;

create table nuet_private.plan_versions (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code in ('free', 'premium')),
  version integer not null check (version > 0),
  active_from timestamptz not null,
  active_to timestamptz check (active_to > active_from),
  published_by uuid references nuet_private.accounts(id) on delete restrict,
  unique (code, version)
);
create unique index plan_current_idx on nuet_private.plan_versions (code) where active_to is null;

create table nuet_private.plan_features (
  plan_version_id uuid not null references nuet_private.plan_versions(id) on delete restrict,
  feature_code text not null check (feature_code in ('bank', 'fixed_path', 'adaptive_path', 'mock', 'custom_mock', 'vocab', 'analytics')),
  enabled boolean not null,
  eligibility_scope text not null check (eligibility_scope in ('free_only', 'all_published', 'own')),
  limit_kind text not null check (limit_kind in ('daily', 'lifetime', 'none')),
  max_units integer check (max_units >= 0),
  quota_group text,
  unit_type text not null check (unit_type in ('question', 'session', 'attempt', 'none')),
  config jsonb not null default '{}' check (jsonb_typeof(config) = 'object'),
  primary key (plan_version_id, feature_code),
  check (
    (limit_kind = 'none' and max_units is null and quota_group is null and unit_type = 'none')
    or (limit_kind <> 'none' and max_units is not null and quota_group is not null and unit_type <> 'none')
  )
);

create table nuet_private.entitlement_grants (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  source_type text not null check (source_type in ('subscription', 'manual', 'test')),
  source_ref text not null,
  plan_code text not null check (plan_code = 'premium'),
  valid_from timestamptz not null,
  valid_until timestamptz not null check (valid_until > valid_from),
  revoked_at timestamptz,
  reason text,
  granted_by uuid references nuet_private.accounts(id) on delete restrict,
  unique (source_type, source_ref)
);
create index entitlement_account_idx on nuet_private.entitlement_grants (account_id, valid_until desc)
  where revoked_at is null;

create table nuet_private.quota_counters (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  quota_group text not null,
  bucket_key text not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (account_id, quota_group, bucket_key)
);

create table nuet_private.quota_disclosures (
  account_id uuid not null,
  quota_group text not null,
  bucket_key text not null,
  unit_id uuid not null,
  allocated_at timestamptz not null default statement_timestamp(),
  session_id uuid,
  primary key (account_id, quota_group, bucket_key, unit_id),
  foreign key (account_id, quota_group, bucket_key)
    references nuet_private.quota_counters(account_id, quota_group, bucket_key) on delete restrict
);

create table nuet_private.access_leases (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  feature text not null check (feature in ('bank', 'fixed_path', 'adaptive_path', 'mock', 'custom_mock', 'vocab')),
  source_type text not null check (source_type in ('practice', 'exam', 'vocabulary')),
  session_id uuid not null,
  plan_version_id uuid not null references nuet_private.plan_versions(id) on delete restrict,
  granted_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > granted_at),
  revoked_at timestamptz,
  unique (source_type, session_id),
  check (
    (source_type = 'practice' and feature in ('bank', 'fixed_path', 'adaptive_path')
      and expires_at - granted_at <= interval '7 days')
    or (source_type = 'exam' and feature in ('mock', 'custom_mock')
      and expires_at - granted_at <= interval '125 minutes')
    or (source_type = 'vocabulary' and feature = 'vocab'
      and expires_at - granted_at between interval '5 minutes' and interval '10 minutes')
  )
);
create index access_leases_actor_idx on nuet_private.access_leases (account_id, expires_at);

insert into nuet_private.platform_settings (setting_key, version, value, status)
values ('quota_service_timezone', 1, '"Asia/Almaty"', 'active');

-- Initial allowances are versioned operating defaults. No commercial offers are seeded.
insert into nuet_private.plan_versions (code, version, active_from)
values ('free', 1, '-infinity'), ('premium', 1, '-infinity');

insert into nuet_private.plan_features
  (plan_version_id, feature_code, enabled, eligibility_scope, limit_kind, max_units, quota_group, unit_type, config)
select p.id, f.feature, f.enabled, f.scope, f.limit_kind, f.max_units, f.quota_group, f.unit_type, f.config::jsonb
from nuet_private.plan_versions p
join (values
  ('free', 'bank', true, 'free_only', 'daily', 10, 'bank_disclosure', 'question', '{}'),
  ('free', 'fixed_path', true, 'free_only', 'none', null, null, 'none', '{}'),
  ('free', 'adaptive_path', true, 'free_only', 'daily', 1, 'adaptive_session', 'session', '{"maxItems":6}'),
  ('free', 'mock', true, 'free_only', 'lifetime', 1, 'mock_preview', 'attempt', '{}'),
  ('free', 'custom_mock', false, 'free_only', 'none', null, null, 'none', '{}'),
  ('free', 'vocab', true, 'free_only', 'daily', 1, 'vocab_session', 'session', '{"minutes":[5],"maxItems":10}'),
  ('free', 'analytics', true, 'own', 'none', null, null, 'none', '{"advanced":false}'),
  ('premium', 'bank', true, 'all_published', 'none', null, null, 'none', '{}'),
  ('premium', 'fixed_path', true, 'all_published', 'none', null, null, 'none', '{}'),
  ('premium', 'adaptive_path', true, 'all_published', 'none', null, null, 'none', '{"maxItems":10}'),
  ('premium', 'mock', true, 'all_published', 'none', null, null, 'none', '{}'),
  ('premium', 'custom_mock', true, 'all_published', 'none', null, null, 'none', '{}'),
  ('premium', 'vocab', true, 'all_published', 'none', null, null, 'none', '{"minutes":[5,10]}'),
  ('premium', 'analytics', true, 'own', 'none', null, null, 'none', '{"advanced":true}')
) as f(plan, feature, enabled, scope, limit_kind, max_units, quota_group, unit_type, config) on p.code = f.plan;

alter table nuet_private.plan_versions enable row level security;
alter table nuet_private.plan_features enable row level security;
alter table nuet_private.entitlement_grants enable row level security;
alter table nuet_private.quota_counters enable row level security;
alter table nuet_private.quota_disclosures enable row level security;
alter table nuet_private.access_leases enable row level security;

create policy rpc_plan_versions on nuet_private.plan_versions for select to nuet_rpc_owner using (true);
create policy rpc_plan_features on nuet_private.plan_features for select to nuet_rpc_owner using (true);
create policy rpc_own_grants on nuet_private.entitlement_grants for select to nuet_rpc_owner
  using ((select auth.uid()) = account_id);
create policy rpc_own_counters on nuet_private.quota_counters to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_own_disclosures on nuet_private.quota_disclosures to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_own_leases on nuet_private.access_leases to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);

grant select on nuet_private.plan_versions, nuet_private.plan_features, nuet_private.entitlement_grants to nuet_rpc_owner;
grant select, insert on nuet_private.quota_disclosures, nuet_private.access_leases to nuet_rpc_owner;
grant select, insert, update on nuet_private.quota_counters to nuet_rpc_owner;

create function nuet_private.current_plan(actor uuid, at_time timestamptz)
returns nuet_private.plan_versions language sql set search_path = '' as $$
  select p from nuet_private.plan_versions p
  where p.code = case when exists (
    select 1 from nuet_private.entitlement_grants e where e.account_id = actor and e.revoked_at is null
      and e.valid_from <= at_time and e.valid_until > at_time
  ) then 'premium' else 'free' end
  and p.active_from <= at_time and (p.active_to is null or p.active_to > at_time)
  order by p.version desc limit 1
$$;

create function nuet_private.service_timezone() returns text
language sql set search_path = '' as $$
  select value #>> '{}' from nuet_private.platform_settings
  where setting_key = 'quota_service_timezone' and status = 'active' and effective_at <= clock_timestamp()
  order by version desc limit 1
$$;

create function nuet_private.quota_bucket(limit_kind text, at_time timestamptz, timezone_name text) returns text
language sql set search_path = '' as $$
  select case limit_kind when 'lifetime' then 'lifetime'
    when 'daily' then to_char((at_time at time zone timezone_name)::date, 'YYYY-MM-DD')
    else null end
$$;

create function nuet_private.access_snapshot(actor uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
  plan nuet_private.plan_versions := nuet_private.current_plan(actor, now_at);
  timezone_name text := nuet_private.service_timezone();
begin
  return jsonb_build_object('plan', plan.code, 'planVersionId', plan.id, 'paidThrough', (
    select max(valid_until) from nuet_private.entitlement_grants
    where account_id = actor and source_type in ('subscription', 'test')
      and revoked_at is null and valid_from <= now_at and valid_until > now_at
  ), 'cancellationScheduled', false, 'features', (
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'code', f.feature_code, 'enabled', f.enabled,
      'lockReason', case when not f.enabled then 'premium_required'
        when q.count >= f.max_units then 'quota_exhausted' end
      )) || jsonb_build_object('limit', f.max_units,
        'used', case when f.max_units is not null then coalesce(q.count, 0) end,
        'resetAt', case when f.limit_kind = 'daily'
          then ((now_at at time zone timezone_name)::date + 1)::timestamp at time zone timezone_name end)
      order by f.feature_code), '[]'::jsonb)
    from nuet_private.plan_features f
    left join nuet_private.quota_counters q on q.account_id = actor and q.quota_group = f.quota_group
      and q.bucket_key = nuet_private.quota_bucket(f.limit_kind, now_at, timezone_name)
    where f.plan_version_id = plan.id
  ));
end
$$;

-- Call this inside the issuance transaction. Units are chosen and scoped by the caller.
create function nuet_private.reserve_quota(feature text, units uuid[], issued_session uuid) returns integer
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  now_at timestamptz;
  chosen_plan nuet_private.plan_versions;
  rule nuet_private.plan_features;
  bucket text;
  used integer;
  allocated integer;
begin
  actor := nuet_private.active_actor();
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || actor::text, 0));
  perform nuet_private.active_actor();
  now_at := clock_timestamp();
  chosen_plan := nuet_private.current_plan(actor, now_at);
  select * into rule from nuet_private.plan_features
    where plan_version_id = chosen_plan.id and feature_code = feature;
  if not found or not rule.enabled then
    raise exception using errcode = 'NX001', message = 'PLAN_REQUIRED';
  end if;
  if units is null or cardinality(units) not between 1 and 100 or array_position(units, null) is not null then
    raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
  end if;
  if rule.limit_kind = 'none' then return 0; end if;
  bucket := nuet_private.quota_bucket(rule.limit_kind, now_at, nuet_private.service_timezone());
  insert into nuet_private.quota_counters(account_id, quota_group, bucket_key)
    values(actor, rule.quota_group, bucket) on conflict do nothing;
  select count into strict used from nuet_private.quota_counters
    where account_id = actor and quota_group = rule.quota_group and bucket_key = bucket for update;
  insert into nuet_private.quota_disclosures(account_id, quota_group, bucket_key, unit_id, session_id)
    select distinct actor, rule.quota_group, bucket, unit, issued_session from unnest(units) as input(unit)
    on conflict do nothing;
  get diagnostics allocated = row_count;
  if used + allocated > rule.max_units then
    raise exception using errcode = 'NX001', message = 'QUOTA_EXCEEDED';
  end if;
  update nuet_private.quota_counters set count = used + allocated, updated_at = clock_timestamp()
    where account_id = actor and quota_group = rule.quota_group and bucket_key = bucket;
  return used + allocated;
end
$$;

create function nuet_private.active_lease(lease_id uuid, scope text, resource_id uuid) returns boolean
language sql set search_path = '' as $$
  select exists (
    select 1 from nuet_private.access_leases l where l.id = lease_id and l.account_id = nuet_private.active_actor()
      and l.source_type = scope and l.session_id = resource_id
      and l.revoked_at is null and l.expires_at > clock_timestamp()
  )
$$;

create or replace function nuet_private.account_snapshot(actor uuid) returns jsonb
language sql set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'profile', to_jsonb(p) - 'account_id',
    'settings', to_jsonb(s) - 'account_id', 'access', nuet_private.access_snapshot(a.id),
    'roles', coalesce((
      select jsonb_agg(r.role order by r.role) from nuet_private.user_roles r
      where r.account_id = a.id and r.revoked_at is null
    ), '[]'::jsonb)
  )
  from nuet_private.accounts a
  join nuet_private.profiles p on p.account_id = a.id
  join nuet_private.user_settings s on s.account_id = a.id
  where a.id = actor
$$;

create function nuet_api.get_access() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return nuet_private.success(nuet_private.access_snapshot(nuet_private.active_actor()));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.set_adaptive(enabled boolean, request_id uuid, expected_revision bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  settings nuet_private.user_settings;
  payload jsonb := jsonb_build_object('enabled', enabled, 'expected_revision', expected_revision);
begin
  actor := nuet_private.active_actor();
  if enabled is null or expected_revision is null or expected_revision < 1 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  if nuet_private.request_replay(actor, 'set_adaptive', request_id, payload) is null then
    select * into strict settings from nuet_private.user_settings where account_id = actor for update;
    if settings.revision <> expected_revision then
      return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', settings.revision));
    end if;
    update nuet_private.user_settings set adaptive_enabled = enabled, revision = revision + 1, updated_at = clock_timestamp()
      where account_id = actor;
    perform nuet_private.save_request(actor, 'set_adaptive', request_id, payload, '{"updated":true}');
  end if;
  return nuet_private.success(nuet_private.account_snapshot(actor), request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

alter function nuet_api.get_access() owner to nuet_rpc_owner;
alter function nuet_api.set_adaptive(boolean,uuid,bigint) owner to nuet_rpc_owner;
revoke all on all functions in schema nuet_private from public, anon, authenticated, service_role;
grant execute on function nuet_private.current_plan(uuid,timestamptz), nuet_private.service_timezone(),
  nuet_private.quota_bucket(text,timestamptz,text), nuet_private.access_snapshot(uuid),
  nuet_private.reserve_quota(text,uuid[],uuid), nuet_private.active_lease(uuid,text,uuid) to nuet_rpc_owner;
revoke all on function nuet_api.get_access(), nuet_api.set_adaptive(boolean,uuid,bigint)
  from public, anon, authenticated, service_role;
grant execute on function nuet_api.get_access(), nuet_api.set_adaptive(boolean,uuid,bigint) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
