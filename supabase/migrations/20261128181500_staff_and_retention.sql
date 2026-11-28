begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nuet_staff_owner') then
    create role nuet_staff_owner nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname = 'nuet_staff_owner'
    and (rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'NUET staff role has unexpected attributes';
  end if;
end
$$;
grant nuet_staff_owner to postgres;
grant usage on schema nuet_private, auth to nuet_staff_owner;
grant execute on function auth.uid() to nuet_staff_owner;
grant usage, create on schema nuet_api to nuet_staff_owner, nuet_rpc_owner;
grant execute on function nuet_private.success(jsonb,uuid), nuet_private.failure(text,uuid,jsonb),
  nuet_private.verified_actor(), nuet_private.active_actor(),
  nuet_private.request_replay(uuid,text,uuid,jsonb),
  nuet_private.save_request(uuid,text,uuid,jsonb,jsonb) to nuet_staff_owner;

create table nuet_private.retention_jobs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  kind text not null check (kind in ('export', 'deletion')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'completed', 'failed')),
  requested_at timestamptz not null default statement_timestamp(),
  processed_at timestamptz,
  approved_by uuid references nuet_private.accounts(id) on delete restrict,
  redacted_evidence jsonb,
  request_id uuid not null,
  unique (account_id, kind, request_id)
);
create unique index retention_pending_idx on nuet_private.retention_jobs(account_id, kind)
  where status in ('pending', 'approved');
alter table nuet_private.retention_jobs enable row level security;

create policy staff_account_records on nuet_private.accounts to nuet_staff_owner
  using (true) with check (true);
create policy staff_role_records on nuet_private.user_roles to nuet_staff_owner
  using (true) with check (true);
create policy staff_manual_grants on nuet_private.entitlement_grants to nuet_staff_owner
  using (source_type = 'manual') with check (source_type = 'manual');
create policy staff_audit_insert on nuet_private.audit_logs for insert to nuet_staff_owner with check (true);
create policy staff_idempotency on nuet_private.idempotency_records to nuet_staff_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);
create policy retention_own_jobs on nuet_private.retention_jobs to nuet_staff_owner
  using ((select auth.uid()) = account_id) with check ((select auth.uid()) = account_id);

grant select on nuet_private.accounts to nuet_staff_owner;
grant update (status, revision, updated_at) on nuet_private.accounts to nuet_staff_owner;
grant select, insert, update on nuet_private.user_roles to nuet_staff_owner;
grant select, insert on nuet_private.idempotency_records, nuet_private.retention_jobs to nuet_staff_owner;
grant select, insert on nuet_private.entitlement_grants to nuet_staff_owner;
grant update (revoked_at) on nuet_private.entitlement_grants to nuet_staff_owner;
grant insert on nuet_private.audit_logs to nuet_staff_owner;

create function nuet_private.recent_auth(require_mfa boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := nuet_private.verified_actor();
  claim jsonb := auth.jwt();
  server_now timestamptz := clock_timestamp();
  freshness integer;
begin
  select (value #>> '{}')::int into freshness from nuet_private.platform_settings
    where setting_key = 'recent_mfa_seconds' and status = 'active' and effective_at <= server_now
    order by version desc limit 1;
  if freshness is null or freshness not between 60 and 1800 then return false; end if;
  return exists (
    select 1 from auth.sessions s join auth.mfa_amr_claims m on m.session_id = s.id
    where s.id = (claim ->> 'session_id')::uuid and s.user_id = actor
      and (not require_mfa or (claim ->> 'aal' = 'aal2' and s.aal::text = 'aal2'))
      and greatest(m.created_at, m.updated_at) between server_now - make_interval(secs => freshness) and server_now
      and (m.authentication_method in ('totp', 'phone', 'webauthn', 'mfa')
        or (not require_mfa and m.authentication_method in ('password', 'oauth')))
  );
end
$$;

create function nuet_private.require_recent_owner() returns uuid
language plpgsql set search_path = '' as $$
declare
  actor uuid := nuet_private.active_actor();
begin
  perform pg_advisory_xact_lock(hashtextextended('nuet:owner-role-changes', 0));
  perform nuet_private.active_actor();
  if not exists (
    select 1 from nuet_private.user_roles where account_id = actor and role = 'owner' and revoked_at is null
  ) then raise exception using errcode = 'NX001', message = 'PERMISSION_DENIED'; end if;
  if not nuet_private.recent_auth(true) then
    raise exception using errcode = 'NX001', message = 'MFA_REQUIRED';
  end if;
  return actor;
end
$$;

create function nuet_private.other_active_owner(target uuid) returns boolean
language sql set search_path = '' as $$
  select exists (
    select 1 from nuet_private.user_roles r join nuet_private.accounts a on a.id = r.account_id
    where r.role = 'owner' and r.revoked_at is null and a.status = 'active' and a.id <> target
  )
$$;

create function nuet_api.admin_assign_role(target uuid, role_name text, enabled boolean, reason text,
  expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  account_row nuet_private.accounts;
  previous boolean;
  payload jsonb := jsonb_build_object('target', target, 'role', role_name, 'enabled', enabled, 'reason', reason, 'revision', expected_revision);
  result jsonb;
begin
  actor := nuet_private.require_recent_owner();
  if role_name is null or role_name not in ('editor', 'admin', 'owner') or enabled is null
    or reason is null or length(btrim(reason)) not between 1 and 300 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  result := nuet_private.request_replay(actor, 'assign_role', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  select * into account_row from nuet_private.accounts where id = target and status = 'active' for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if expected_revision is distinct from account_row.revision then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', account_row.revision));
  end if;
  select exists (select 1 from nuet_private.user_roles where account_id = target and role = role_name
    and revoked_at is null) into previous;
  if previous and not enabled and role_name = 'owner' and not nuet_private.other_active_owner(target) then
    return nuet_private.failure('PERMISSION_DENIED', request_id);
  end if;
  if previous is distinct from enabled then
    if enabled then
      insert into nuet_private.user_roles(account_id, role, assigned_by, assigned_at)
        values(target, role_name, actor, clock_timestamp())
        on conflict(account_id, role) do update set assigned_by = excluded.assigned_by,
          assigned_at = excluded.assigned_at, revoked_at = null;
    else
      update nuet_private.user_roles set revoked_at = clock_timestamp() where account_id = target and role = role_name;
    end if;
    update nuet_private.accounts set revision = revision + 1, updated_at = clock_timestamp() where id = target
      returning * into account_row;
    insert into nuet_private.audit_logs(actor_id, actor_kind, action, resource_kind, resource_id, request_id,
      redacted_before_after, reason)
      values(actor, 'account', 'assign_role', 'account', target, request_id,
        jsonb_build_object('role', role_name, 'before', previous, 'after', enabled), btrim(reason));
  end if;
  result := jsonb_build_object('revision', account_row.revision, 'enabled', enabled);
  perform nuet_private.save_request(actor, 'assign_role', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.admin_set_account_state(target uuid, state text, reason text,
  expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  account_row nuet_private.accounts;
  previous text;
  payload jsonb := jsonb_build_object('target', target, 'state', state, 'reason', reason, 'revision', expected_revision);
  result jsonb;
begin
  actor := nuet_private.require_recent_owner();
  if state is null or state not in ('active', 'suspended') or target is null
    or reason is null or length(btrim(reason)) not between 1 and 300 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  result := nuet_private.request_replay(actor, 'account_state', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || target::text, 0));
  select * into account_row from nuet_private.accounts where id = target and status in ('active', 'suspended') for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if expected_revision is distinct from account_row.revision then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', account_row.revision));
  end if;
  if state = 'suspended' and exists (
    select 1 from nuet_private.user_roles where account_id = target and role = 'owner' and revoked_at is null
  ) and not nuet_private.other_active_owner(target) then
    return nuet_private.failure('PERMISSION_DENIED', request_id);
  end if;
  previous := account_row.status;
  if previous <> state then
    update nuet_private.accounts set status = state, revision = revision + 1, updated_at = clock_timestamp()
      where id = target returning * into account_row;
    insert into nuet_private.audit_logs(actor_id, actor_kind, action, resource_kind, resource_id, request_id,
      redacted_before_after, reason)
      values(actor, 'account', 'account_state', 'account', target, request_id,
        jsonb_build_object('before', previous, 'after', state), btrim(reason));
  end if;
  result := jsonb_build_object('revision', account_row.revision, 'status', account_row.status);
  perform nuet_private.save_request(actor, 'account_state', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.admin_grant_access(target uuid, valid_until timestamptz, reason text, request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  grant_id uuid;
  now_at timestamptz;
  payload jsonb := jsonb_build_object('target', target, 'valid_until', valid_until, 'reason', reason);
  result jsonb;
begin
  actor := nuet_private.require_recent_owner();
  if target is null or valid_until is null or not isfinite(valid_until)
    or reason is null or length(btrim(reason)) not between 1 and 300 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  result := nuet_private.request_replay(actor, 'manual_grant', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || target::text, 0));
  now_at := clock_timestamp();
  if valid_until <= now_at then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  if not exists (select 1 from nuet_private.accounts where id = target and status = 'active') then
    return nuet_private.failure('NOT_FOUND', request_id);
  end if;
  insert into nuet_private.entitlement_grants(account_id, source_type, source_ref, plan_code, valid_from, valid_until, reason, granted_by)
    values(target, 'manual', actor::text || ':' || request_id::text, 'premium', now_at, valid_until, btrim(reason), actor)
    returning id into grant_id;
  insert into nuet_private.audit_logs(actor_id, actor_kind, action, resource_kind, resource_id, request_id, redacted_before_after, reason)
    values(actor, 'account', 'manual_grant', 'entitlement', grant_id, request_id,
      jsonb_build_object('account_id', target, 'valid_until', valid_until), btrim(reason));
  result := jsonb_build_object('grantId', grant_id, 'validUntil', valid_until);
  perform nuet_private.save_request(actor, 'manual_grant', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.admin_revoke_grant(grant_id uuid, reason text, request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  target uuid;
  payload jsonb := jsonb_build_object('grant_id', grant_id, 'reason', reason);
  result jsonb;
begin
  actor := nuet_private.require_recent_owner();
  if grant_id is null or reason is null or length(btrim(reason)) not between 1 and 300 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  result := nuet_private.request_replay(actor, 'revoke_manual_grant', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  select account_id into target from nuet_private.entitlement_grants where id = grant_id and source_type = 'manual';
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || target::text, 0));
  update nuet_private.entitlement_grants set revoked_at = clock_timestamp() where id = grant_id and revoked_at is null;
  if found then
    insert into nuet_private.audit_logs(actor_id, actor_kind, action, resource_kind, resource_id, request_id, reason)
      values(actor, 'account', 'revoke_manual_grant', 'entitlement', grant_id, request_id, btrim(reason));
  end if;
  result := jsonb_build_object('grantId', grant_id, 'revoked', true);
  perform nuet_private.save_request(actor, 'revoke_manual_grant', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_private.make_retention_request(operation text, confirmed boolean, request_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid;
  account_state text;
  job nuet_private.retention_jobs;
begin
  actor := nuet_private.verified_actor();
  if request_id is null then return nuet_private.failure('VALIDATION_ERROR'); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:owner-role-changes', 0));
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:' || actor::text, 0));
  select status into account_state from nuet_private.accounts where id = actor for update;
  if not found or account_state not in ('active', 'deletion_requested') then
    return nuet_private.failure('ACCOUNT_SUSPENDED', request_id);
  end if;
  select * into job from nuet_private.retention_jobs j where j.account_id = actor and j.kind = operation
    and (j.request_id = make_retention_request.request_id or j.status in ('pending', 'approved'))
    order by j.requested_at desc limit 1;
  if found then
    return nuet_private.success(jsonb_build_object('jobId', job.id, 'status', job.status), request_id);
  end if;
  if account_state <> 'active' then return nuet_private.failure('ACCOUNT_SUSPENDED', request_id); end if;
  if operation = 'deletion' then
    if confirmed is distinct from true then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
    if not nuet_private.recent_auth(false) then return nuet_private.failure('MFA_REQUIRED', request_id); end if;
    if exists (select 1 from nuet_private.user_roles where account_id = actor and role = 'owner' and revoked_at is null)
      and not nuet_private.other_active_owner(actor) then
      return nuet_private.failure('PERMISSION_DENIED', request_id);
    end if;
    update nuet_private.accounts set status = 'deletion_requested', revision = revision + 1, updated_at = clock_timestamp()
      where id = actor;
  end if;
  insert into nuet_private.retention_jobs(account_id, kind, request_id) values(actor, operation, request_id) returning * into job;
  insert into nuet_private.audit_logs(actor_id, actor_kind, action, resource_kind, resource_id, request_id)
    values(actor, 'account', 'request_' || operation, 'retention_job', job.id, request_id);
  return nuet_private.success(jsonb_build_object('jobId', job.id, 'status', job.status), request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.request_export(request_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select nuet_private.make_retention_request('export', true, request_id)
$$;

create function nuet_api.request_delete(request_id uuid, confirmed boolean) returns jsonb
language sql security definer set search_path = '' as $$
  select nuet_private.make_retention_request('deletion', confirmed, request_id)
$$;

create function nuet_api.get_job_status(job_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  job nuet_private.retention_jobs;
begin
  actor := nuet_private.verified_actor();
  if not exists (select 1 from nuet_private.accounts where id = actor and status in ('active', 'deletion_requested')) then
    return nuet_private.failure('ACCOUNT_SUSPENDED');
  end if;
  select * into job from nuet_private.retention_jobs where account_id = actor and id = job_id;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('jobId', job.id, 'kind', job.kind, 'status', job.status,
    'requestedAt', job.requested_at, 'processedAt', job.processed_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.accept_policy(policy_kind text, version text, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  receipt timestamptz;
  payload jsonb := jsonb_build_object('kind', policy_kind, 'version', version);
  result jsonb;
begin
  actor := nuet_private.active_actor();
  if policy_kind is null or policy_kind not in ('privacy', 'terms') or version is null
    or length(version) not between 1 and 80 then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  result := nuet_private.request_replay(actor, 'policy_consent', request_id, payload);
  if result is not null then return nuet_private.success(result, request_id); end if;
  if not exists (select 1 from nuet_private.platform_settings s where s.setting_key = 'policy:' || policy_kind
    and s.status = 'active' and s.effective_at <= clock_timestamp() and s.value ->> 'version' = accept_policy.version) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  insert into nuet_private.consent_acceptances(account_id, policy_kind, policy_version)
    values(actor, policy_kind, version) on conflict do nothing;
  select a.accepted_at into strict receipt from nuet_private.consent_acceptances a where a.account_id = actor
    and a.policy_kind = accept_policy.policy_kind and a.policy_version = version;
  result := jsonb_build_object('acceptedAt', receipt);
  perform nuet_private.save_request(actor, 'policy_consent', request_id, payload, result);
  return nuet_private.success(result, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

alter function nuet_api.admin_assign_role(uuid,text,boolean,text,bigint,uuid) owner to nuet_staff_owner;
alter function nuet_api.admin_set_account_state(uuid,text,text,bigint,uuid) owner to nuet_staff_owner;
alter function nuet_api.admin_grant_access(uuid,timestamptz,text,uuid) owner to nuet_staff_owner;
alter function nuet_api.admin_revoke_grant(uuid,text,uuid) owner to nuet_staff_owner;
alter function nuet_api.request_export(uuid) owner to nuet_staff_owner;
alter function nuet_api.request_delete(uuid,boolean) owner to nuet_staff_owner;
alter function nuet_api.get_job_status(uuid) owner to nuet_staff_owner;
alter function nuet_api.accept_policy(text,text,uuid) owner to nuet_rpc_owner;

revoke all on function nuet_private.recent_auth(boolean), nuet_private.require_recent_owner(),
  nuet_private.other_active_owner(uuid), nuet_private.make_retention_request(text,boolean,uuid)
  from public, anon, authenticated, service_role;
grant execute on function nuet_private.recent_auth(boolean), nuet_private.require_recent_owner(),
  nuet_private.other_active_owner(uuid), nuet_private.make_retention_request(text,boolean,uuid) to nuet_staff_owner;
revoke all on function nuet_api.admin_assign_role(uuid,text,boolean,text,bigint,uuid),
  nuet_api.admin_set_account_state(uuid,text,text,bigint,uuid), nuet_api.admin_grant_access(uuid,timestamptz,text,uuid),
  nuet_api.admin_revoke_grant(uuid,text,uuid), nuet_api.request_export(uuid), nuet_api.request_delete(uuid,boolean),
  nuet_api.get_job_status(uuid), nuet_api.accept_policy(text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_assign_role(uuid,text,boolean,text,bigint,uuid),
  nuet_api.admin_set_account_state(uuid,text,text,bigint,uuid), nuet_api.admin_grant_access(uuid,timestamptz,text,uuid),
  nuet_api.admin_revoke_grant(uuid,text,uuid), nuet_api.request_export(uuid), nuet_api.request_delete(uuid,boolean),
  nuet_api.get_job_status(uuid), nuet_api.accept_policy(text,text,uuid) to authenticated;
revoke create on schema nuet_api from nuet_staff_owner, nuet_rpc_owner;

commit;
