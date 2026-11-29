begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nuet_rpc_owner') then
    create role nuet_rpc_owner nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'nuet_rpc_owner'
      and (rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'NUET RPC role has unexpected attributes';
  end if;
end
$$;
grant nuet_rpc_owner to postgres;

create schema nuet_private;
create schema nuet_api;
revoke all on schema nuet_private, nuet_api from public, anon, authenticated;
grant usage, create on schema nuet_private, nuet_api to nuet_rpc_owner;
grant usage on schema nuet_api to anon, authenticated;
grant usage on schema auth to nuet_rpc_owner;
grant execute on function auth.uid() to nuet_rpc_owner;

alter default privileges revoke execute on functions from public;
alter default privileges for role nuet_rpc_owner revoke execute on functions from public;
alter default privileges in schema nuet_private, nuet_api
  revoke execute on functions from anon, authenticated, service_role;
alter default privileges in schema nuet_private, nuet_api
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema nuet_private, nuet_api
  revoke all on sequences from public, anon, authenticated, service_role;

create table nuet_private.accounts (
  id uuid primary key references auth.users(id) on delete restrict,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'deletion_requested', 'deleted')),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  deleted_at timestamptz,
  revision bigint not null default 1 check (revision >= 1)
);

create table nuet_private.profiles (
  account_id uuid primary key references nuet_private.accounts(id) on delete restrict,
  display_name text not null default '' check (char_length(display_name) <= 70),
  avatar_asset_id uuid,
  exam_date date,
  daily_goal integer not null default 20 check (daily_goal between 1 and 200),
  raw_goal_correct integer,
  raw_goal_total integer,
  locale text not null default 'en' check (length(locale) between 2 and 35),
  timezone text not null default 'Asia/Almaty' check (length(timezone) between 1 and 63),
  dark_theme boolean not null default false,
  updated_at timestamptz not null default statement_timestamp(),
  revision bigint not null default 1 check (revision >= 1),
  check (
    (raw_goal_correct is null and raw_goal_total is null)
    or (raw_goal_correct is not null and raw_goal_total is not null
      and raw_goal_total between 1 and 60 and raw_goal_correct between 0 and raw_goal_total)
  )
);

create table nuet_private.user_roles (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  role text not null check (role in ('student', 'editor', 'admin', 'owner')),
  assigned_by uuid references nuet_private.accounts(id) on delete restrict,
  assigned_at timestamptz not null default statement_timestamp(),
  revoked_at timestamptz,
  primary key (account_id, role),
  check (revoked_at is null or revoked_at >= assigned_at)
);

create table nuet_private.user_settings (
  account_id uuid primary key references nuet_private.accounts(id) on delete restrict,
  adaptive_enabled boolean not null default false,
  preferred_subject_id uuid,
  notice_preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(notice_preferences) = 'object'),
  updated_at timestamptz not null default statement_timestamp(),
  revision bigint not null default 1 check (revision >= 1)
);

create table nuet_private.consent_acceptances (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  policy_kind text not null check (policy_kind in ('terms', 'privacy')),
  policy_version text not null check (length(policy_version) between 1 and 80),
  accepted_at timestamptz not null default statement_timestamp(),
  primary key (account_id, policy_kind, policy_version)
);

create table nuet_private.idempotency_records (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  namespace text not null,
  request_id uuid not null,
  payload_hash bytea not null,
  result jsonb not null,
  created_at timestamptz not null default statement_timestamp(),
  primary key (account_id, namespace, request_id)
);

create table nuet_private.platform_settings (
  setting_key text not null,
  version bigint not null check (version >= 1),
  value jsonb not null,
  status text not null check (status in ('draft', 'active', 'retired')),
  changed_by uuid references nuet_private.accounts(id) on delete restrict,
  effective_at timestamptz not null default statement_timestamp(),
  primary key (setting_key, version)
);

create table nuet_private.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references nuet_private.accounts(id) on delete restrict,
  actor_kind text not null check (actor_kind in ('account', 'system')),
  action text not null,
  resource_kind text not null,
  resource_id uuid not null,
  request_id uuid,
  occurred_at timestamptz not null default statement_timestamp(),
  redacted_before_after jsonb not null default '{}'::jsonb,
  reason text
);

create index audit_logs_resource_idx on nuet_private.audit_logs (resource_kind, resource_id, occurred_at desc);
create index audit_logs_actor_idx on nuet_private.audit_logs (actor_id, occurred_at desc);

insert into nuet_private.platform_settings (setting_key, version, value, status)
values ('recent_mfa_seconds', 1, '600', 'active');

alter table nuet_private.accounts enable row level security;
alter table nuet_private.profiles enable row level security;
alter table nuet_private.user_roles enable row level security;
alter table nuet_private.user_settings enable row level security;
alter table nuet_private.consent_acceptances enable row level security;
alter table nuet_private.idempotency_records enable row level security;
alter table nuet_private.platform_settings enable row level security;
alter table nuet_private.audit_logs enable row level security;

create policy rpc_own_account on nuet_private.accounts to nuet_rpc_owner
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy rpc_own_profile on nuet_private.profiles to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_own_roles on nuet_private.user_roles to nuet_rpc_owner
  using ((select auth.uid()) = account_id)
  with check ((select auth.uid()) = account_id and role = 'student'
    and assigned_by is null and revoked_at is null);
create policy rpc_own_settings on nuet_private.user_settings to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_own_consent on nuet_private.consent_acceptances to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_own_idempotency on nuet_private.idempotency_records to nuet_rpc_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy rpc_active_config on nuet_private.platform_settings for select to nuet_rpc_owner
  using (status = 'active');

grant select, insert on nuet_private.accounts, nuet_private.user_roles,
  nuet_private.consent_acceptances, nuet_private.idempotency_records to nuet_rpc_owner;
grant select, insert, update on nuet_private.profiles, nuet_private.user_settings to nuet_rpc_owner;
grant select on nuet_private.platform_settings to nuet_rpc_owner;

create function nuet_private.success(data jsonb, request_id uuid default null) returns jsonb
language sql set search_path = '' as $$
  with headers as materialized (
    select set_config('response.headers', '[{"Cache-Control":"private, no-store"}]', true)
  )
  select jsonb_build_object('ok', true, 'data', data, 'server_now', clock_timestamp())
    || case when request_id is null then '{}'::jsonb else jsonb_build_object('request_id', request_id) end
  from headers
$$;

create function nuet_private.failure(code text, request_id uuid default null, details jsonb default '{}'::jsonb) returns jsonb
language sql set search_path = '' as $$
  with headers as materialized (
    select set_config('response.headers', '[{"Cache-Control":"private, no-store"}]', true)
  )
  select jsonb_build_object('ok', false, 'server_now', clock_timestamp(),
    'error', jsonb_build_object('code', code, 'message', case code
      when 'EMAIL_UNVERIFIED' then 'Confirm your email before continuing.'
      when 'UNAUTHENTICATED' then 'Sign in to continue.'
      when 'ACCOUNT_SUSPENDED' then 'Your account cannot access the workspace.'
      when 'REVISION_CONFLICT' then 'This record changed. Review the current version.'
      when 'IDEMPOTENCY_CONFLICT' then 'This request identifier already belongs to another operation.'
      when 'VALIDATION_ERROR' then 'Check the submitted values and try again.'
      when 'MFA_REQUIRED' then 'Complete multifactor verification to continue.'
      when 'PLAN_REQUIRED' then 'This feature requires higher access.'
      when 'QUOTA_EXCEEDED' then 'The access limit for this feature was reached.'
      when 'PAYMENT_NOT_CONFIGURED' then 'Checkout is unavailable.'
      else 'This operation is unavailable.'
    end, 'retryable', false, 'details', details))
    || case when request_id is null then '{}'::jsonb else jsonb_build_object('request_id', request_id) end
  from headers
$$;

-- Read current Auth identity and session even with RLS on Supabase-owned tables.
-- This private entry point always derives the identity from the signed request.
create function nuet_private.verified_actor() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  session_text text := auth.jwt() ->> 'session_id';
  account_user record;
begin
  if actor is null or session_text is null
    or session_text !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception using errcode = 'NX001', message = 'UNAUTHENTICATED';
  end if;
  select email_confirmed_at, is_anonymous, deleted_at, banned_until into account_user
    from auth.users where id = actor;
  if not found or account_user.deleted_at is not null or not exists (
    select 1 from auth.sessions
    where id = session_text::uuid and user_id = actor
      and (not_after is null or not_after > clock_timestamp())
  ) then
    raise exception using errcode = 'NX001', message = 'UNAUTHENTICATED';
  end if;
  if account_user.banned_until > clock_timestamp() then
    raise exception using errcode = 'NX001', message = 'ACCOUNT_SUSPENDED';
  end if;
  if account_user.is_anonymous or account_user.email_confirmed_at is null then
    raise exception using errcode = 'NX001', message = 'EMAIL_UNVERIFIED';
  end if;
  return actor;
end
$$;

create function nuet_private.active_actor() returns uuid
language plpgsql set search_path = '' as $$
declare
  actor uuid := nuet_private.verified_actor();
  state text;
begin
  select status into state from nuet_private.accounts where id = actor;
  if not found then
    raise exception using errcode = 'NX001', message = 'UNAUTHENTICATED';
  end if;
  if state <> 'active' then
    raise exception using errcode = 'NX001', message = 'ACCOUNT_SUSPENDED';
  end if;
  return actor;
end
$$;

create function nuet_private.account_snapshot(actor uuid) returns jsonb
language sql set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'profile', to_jsonb(p) - 'account_id',
    'settings', to_jsonb(s) - 'account_id',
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

create function nuet_api.account_bootstrap(request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid;
begin
  if request_id is null then return nuet_private.failure('VALIDATION_ERROR'); end if;
  actor := nuet_private.verified_actor();
  insert into nuet_private.accounts(id) values (actor) on conflict do nothing;
  perform nuet_private.active_actor();
  insert into nuet_private.profiles(account_id) values (actor) on conflict do nothing;
  insert into nuet_private.user_settings(account_id) values (actor) on conflict do nothing;
  insert into nuet_private.user_roles(account_id, role) values (actor, 'student') on conflict do nothing;
  return nuet_private.success(nuet_private.account_snapshot(actor), request_id);
exception when sqlstate 'NX001' then
  return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.get_me() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return nuet_private.success(nuet_private.account_snapshot(nuet_private.active_actor()));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.account_bootstrap(uuid) owner to nuet_rpc_owner;
alter function nuet_api.get_me() owner to nuet_rpc_owner;
revoke all on all functions in schema nuet_private, nuet_api from public, anon, authenticated, service_role;
grant execute on all functions in schema nuet_private to nuet_rpc_owner;
grant execute on function nuet_api.account_bootstrap(uuid), nuet_api.get_me() to authenticated;
revoke create on schema nuet_private, nuet_api from nuet_rpc_owner;

commit;
