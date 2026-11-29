begin;
grant create on schema nuet_api to nuet_dodo_owner;

alter table nuet_private.payment_records alter column subscription_id drop not null,
  add constraint payment_subscription_required check(provider='dodo_test' or subscription_id is not null);

create function nuet_api.dodo_record_unattached_payment(receipt uuid,token uuid,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  job nuet_private.billing_events;
  attempt nuet_private.checkout_attempts;
  actor uuid:=(details->>'accountId')::uuid;
  kind text:=details->>'state';
begin
  select * into job from nuet_private.billing_events e where e.id=receipt and e.processing_token=token
    and e.provider='dodo_test' and e.processing_state='received' and e.lease_until>clock_timestamp() for update;
  if not found then return nuet_private.failure('REVISION_CONFLICT'); end if;
  if actor is null or not nuet_private.dodo_test_allowed(actor) or kind is null or kind not in ('processing','failed','cancelled') then
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||actor::text,0));
  select * into attempt from nuet_private.checkout_attempts c
    where c.id=(details->>'checkoutId')::uuid and c.account_id=actor and c.dodo_test for update;
  if attempt.id is null or (attempt.external_session_ref is not null and attempt.external_session_ref is distinct from details->>'session')
    or details->>'id' is distinct from job.resource_ref then return nuet_private.failure('BILLING_ASSOCIATION'); end if;
  insert into nuet_private.payment_records(account_id,provider,provider_payment_ref,external_ref,offer_id,amount_minor,currency,state,paid_at)
    values(actor,'dodo_test',gen_random_uuid(),details->>'id',attempt.offer_id,(details->>'amount')::bigint,
      details->>'currency',kind,(details->>'createdAt')::timestamptz)
    on conflict (external_ref) where provider='dodo_test' do update set state=excluded.state
      where payment_records.account_id=actor and payment_records.subscription_id is null;
  update nuet_private.billing_events set processing_state='applied',applied_at=clock_timestamp(),sanitized_error_code=null,
    processing_token=null,lease_until=null where id=receipt;
  if kind='cancelled' then
    update nuet_private.checkout_attempts c set status='failed',hosted_url=null where c.id=attempt.id and c.status='pending';
  end if;
  return nuet_private.success(jsonb_build_object('state','applied'));
end
$$;

create function nuet_api.dodo_reconcile_seed(actor uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare seeded integer;
begin
  -- One outstanding synthetic receipt per subscription and quarter of an hour.
  insert into nuet_private.billing_events(provider,event_ref,external_ref,payload_hash,provider_created_at,type,
      processing_state,resource_kind,resource_ref,retry_at)
    select 'dodo_test',gen_random_uuid(),key,sha256(convert_to(key,'UTF8')),clock_timestamp(),'subscription.reconcile',
      'received','subscription',s.external_ref,clock_timestamp()
    from nuet_private.subscriptions s cross join lateral (
      select 'reconcile_'||s.external_ref||'_'||floor(extract(epoch from statement_timestamp())/900)::bigint as key) q
    where s.provider='dodo_test' and (actor is null or s.account_id=actor) and nuet_private.dodo_test_allowed(s.account_id)
      and (s.provider_state in ('pending','active','on_hold','past_due','paused') or s.paid_through>now()-interval '90 days')
      and not exists(select 1 from nuet_private.billing_events b where b.provider='dodo_test' and b.external_ref=q.key)
    order by s.snapshot_started_at nulls first,s.id limit 100
    on conflict(external_ref) where provider='dodo_test' do nothing;
  get diagnostics seeded=row_count;
  return nuet_private.success(jsonb_build_object('seeded',seeded));
end
$$;

create function nuet_api.dodo_pending_checkouts(actor uuid default null) returns jsonb
language sql security definer set search_path='' as $$
  select nuet_private.success(coalesce(jsonb_agg(to_jsonb(p)),'[]')) from (
    select c.id,c.external_session_ref from nuet_private.checkout_attempts c
    where c.dodo_test and c.status='pending' and c.external_session_ref is not null
      and nuet_private.dodo_test_allowed(c.account_id) and (actor is null or c.account_id=actor)
    order by c.id limit 15
  ) p
$$;

-- The caller's JWT is forwarded only to this role-and-MFA gate for staff mutations.
create function nuet_api.dodo_owner_action(target uuid,purpose text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if not exists(select 1 from nuet_private.user_roles r where r.account_id=actor and r.revoked_at is null and r.role='owner')
    then return nuet_private.failure('PERMISSION_DENIED'); end if;
  if nuet_private.recent_auth(true) is distinct from true then return nuet_private.failure('MFA_REQUIRED'); end if;
  if target is null or purpose is null or length(btrim(purpose)) not between 1 and 300
    then return nuet_private.failure('VALIDATION_ERROR'); end if;
  if not nuet_private.dodo_test_allowed(target) then return nuet_private.failure('NOT_FOUND'); end if;
  insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id,reason)
    values(actor,'account','owner_schedule_dodo_cancellation','dodo_test_subscription',target,btrim(purpose));
  return nuet_private.success(jsonb_build_object('target',target));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.dodo_manage_target(actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare customer text; subscription text;
begin
  if not nuet_private.dodo_test_allowed(actor) or not exists(select 1 from nuet_private.accounts a where a.id=actor and a.status='active')
    then return nuet_private.failure('PERMISSION_DENIED'); end if;
  select c.customer_ref into customer from nuet_private.provider_customers c where c.provider='dodo_test' and c.account_id=actor;
  select s.external_ref into subscription from nuet_private.subscriptions s
    where s.provider='dodo_test' and s.account_id=actor and s.provider_state in ('active','past_due','on_hold','paused')
    order by s.snapshot_started_at desc limit 1;
  return nuet_private.success(jsonb_build_object('customer',customer,'subscription',subscription));
end
$$;

create function nuet_api.dodo_webhook_failures() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if not exists(select 1 from nuet_private.user_roles r where r.account_id=actor and r.revoked_at is null and r.role='owner')
    then return nuet_private.failure('PERMISSION_DENIED'); end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then return nuet_private.failure('SUPPORT_MFA_REQUIRED'); end if;
  return nuet_private.success(coalesce((select jsonb_agg(to_jsonb(result) order by result.received_at desc) from (
    select id,type,processing_state,tries,sanitized_error_code,received_at from nuet_private.billing_events
    where provider='dodo_test' and (sanitized_error_code is not null or payload_mismatch_at is not null)
    order by received_at desc limit 30) result),'[]'));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.dodo_billing_audit() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if not exists(select 1 from nuet_private.user_roles r where r.account_id=actor and r.revoked_at is null and r.role='owner')
    then return nuet_private.failure('PERMISSION_DENIED'); end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then return nuet_private.failure('SUPPORT_MFA_REQUIRED'); end if;
  return nuet_private.success(coalesce((select jsonb_agg(to_jsonb(result) order by result.occurred_at desc) from (
    select id,action,resource_kind,occurred_at from nuet_private.audit_logs
    where resource_kind in ('dodo_test_subscription','dodo_test_checkout','dodo_test_event')
    order by occurred_at desc,id desc limit 30) result),'[]'));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;
grant select (id,action,resource_kind,occurred_at) on nuet_private.audit_logs to nuet_dodo_owner;
create policy dodo_billing_audit_read on nuet_private.audit_logs for select to nuet_dodo_owner
  using(resource_kind in ('dodo_test_subscription','dodo_test_checkout','dodo_test_event'));

alter function nuet_api.dodo_record_unattached_payment(uuid,uuid,jsonb) owner to nuet_dodo_owner;
alter function nuet_api.dodo_reconcile_seed(uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_pending_checkouts(uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_owner_action(uuid,text) owner to nuet_dodo_owner;
alter function nuet_api.dodo_manage_target(uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_webhook_failures() owner to nuet_dodo_owner;
alter function nuet_api.dodo_billing_audit() owner to nuet_dodo_owner;
revoke all on function nuet_api.dodo_record_unattached_payment(uuid,uuid,jsonb),nuet_api.dodo_reconcile_seed(uuid),
  nuet_api.dodo_pending_checkouts(uuid),nuet_api.dodo_owner_action(uuid,text),nuet_api.dodo_manage_target(uuid),nuet_api.dodo_webhook_failures(),nuet_api.dodo_billing_audit()
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.dodo_record_unattached_payment(uuid,uuid,jsonb),nuet_api.dodo_reconcile_seed(uuid),nuet_api.dodo_pending_checkouts(uuid),
  nuet_api.dodo_manage_target(uuid) to service_role;
grant execute on function nuet_api.dodo_owner_action(uuid,text),nuet_api.dodo_webhook_failures(),nuet_api.dodo_billing_audit() to authenticated;
revoke create on schema nuet_api from nuet_dodo_owner;
commit;
