begin;
grant create on schema nuet_api,nuet_private to nuet_dodo_owner;

create function nuet_api.dodo_reserve_checkout(actor uuid,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  attempt nuet_private.checkout_attempts;
  offer nuet_private.billing_offers;
  customer text;
begin
  if actor is null or request_id is null then return nuet_private.failure('VALIDATION_ERROR'); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||actor::text,0));
  if not nuet_private.dodo_test_allowed(actor) or not exists (
    select 1 from nuet_private.accounts a where a.id=actor and a.status='active'
  ) then return nuet_private.failure('PERMISSION_DENIED'); end if;
  if exists(select 1 from nuet_private.subscriptions s where s.account_id=actor and s.provider='dodo_test'
    and (s.provider_state in ('active','on_hold','past_due','pending','paused')
      or (s.paid_through>clock_timestamp() and s.normalized_state<>'revoked')))
  then return nuet_private.failure('ACTIVE_SUBSCRIPTION'); end if;
  update nuet_private.checkout_attempts a set status='uncertain' where a.dodo_test and a.account_id=actor
    and a.status='creating' and a.created_at<clock_timestamp()-interval '1 minute';
  select * into attempt from nuet_private.checkout_attempts a where a.dodo_test and a.account_id=actor
    and (a.request_id=dodo_reserve_checkout.request_id or a.status in ('creating','uncertain','pending'))
  order by (a.status in ('creating','uncertain','pending')) desc,a.expires_at desc limit 1;
  if found then
    return nuet_private.success(jsonb_build_object('id',attempt.id,'state',attempt.status,'url',attempt.hosted_url,
      'sessionRef',attempt.external_session_ref,'create',false));
  end if;
  select * into offer from nuet_private.billing_offers o where o.provider='dodo_test' and o.enabled and o.effective_at<=now()
    order by o.version desc limit 1;
  if not found then return nuet_private.failure('PAYMENT_NOT_CONFIGURED'); end if;
  select c.customer_ref into customer from nuet_private.provider_customers c where c.account_id=actor and c.provider='dodo_test';
  insert into nuet_private.checkout_attempts(account_id,offer_id,offer_version,status,request_id,expires_at,dodo_test)
  values(actor,offer.id,offer.version,'creating',request_id,'infinity',true) returning * into attempt;
  insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id)
    values(actor,'account','checkout_reserved','dodo_test_checkout',attempt.id);
  return nuet_private.success(jsonb_build_object('id',attempt.id,'state','creating','create',true,
    'product',offer.provider_price_ref,'amount',offer.amount_minor,'currency',offer.currency,'customer',customer));
end
$$;

create function nuet_api.dodo_checkout_result(checkout_id uuid,outcome text,external_session text default null,checkout_url text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare attempt nuet_private.checkout_attempts;
begin
  if outcome is null or outcome not in ('pending','failed','uncertain')
    or (outcome='pending' and (external_session is null or external_session !~ '^cks_[A-Za-z0-9_-]{1,120}$' or checkout_url is null))
    or (outcome<>'pending' and (external_session is not null or checkout_url is not null))
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  select * into attempt from nuet_private.checkout_attempts c where c.id=checkout_id and c.dodo_test;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||attempt.account_id::text,0));
  update nuet_private.checkout_attempts c set status=outcome,external_session_ref=external_session,hosted_url=checkout_url
    where c.id=checkout_id and c.status='creating' returning * into attempt;
  if not found then select * into attempt from nuet_private.checkout_attempts c where c.id=checkout_id; end if;
  return nuet_private.success(jsonb_build_object('id',attempt.id,'state',attempt.status,'url',attempt.hosted_url,'create',false));
end
$$;

create function nuet_api.dodo_enqueue_event(event_ref text,event_hash text,event_type text,event_time timestamptz,
  object_kind text,object_ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare row nuet_private.billing_events;
begin
  if event_ref is null or event_ref !~ '^[A-Za-z0-9_-]{3,160}$' or event_hash is null or event_hash !~ '^[0-9a-f]{64}$'
    or event_type is null or event_type !~ '^(payment|subscription|refund|dispute)\.[a-z_]{2,40}$'
    or event_time is null or not isfinite(event_time) or event_time>clock_timestamp()+interval '5 minutes'
    or object_kind is null or object_kind not in ('payment','subscription','refund','dispute')
    or object_ref is null or object_ref !~ '^[A-Za-z0-9_-]{3,160}$'
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  insert into nuet_private.billing_events(provider,event_ref,external_ref,payload_hash,provider_created_at,type,
    processing_state,resource_kind,resource_ref,retry_at)
  values('dodo_test',gen_random_uuid(),dodo_enqueue_event.event_ref,decode(event_hash,'hex'),event_time,event_type,
    'received',object_kind,object_ref,clock_timestamp())
  on conflict (external_ref) where provider='dodo_test' do nothing returning * into row;
  if found then return nuet_private.success(jsonb_build_object('receipt',row.id,'duplicate',false)); end if;
  select * into strict row from nuet_private.billing_events b where b.provider='dodo_test' and b.external_ref=dodo_enqueue_event.event_ref;
  if row.payload_hash<>decode(event_hash,'hex') then
    update nuet_private.billing_events set payload_mismatch_at=clock_timestamp() where id=row.id;
    return nuet_private.failure('IDEMPOTENCY_CONFLICT');
  end if;
  return nuet_private.success(jsonb_build_object('receipt',row.id,'duplicate',true));
end
$$;

create function nuet_api.dodo_claim_events(only_id uuid default null) returns jsonb
language sql security definer set search_path='' as $$
  with due as (
    select b.id from nuet_private.billing_events b where b.provider='dodo_test' and b.processing_state='received'
      and (only_id is null or b.id=only_id) and b.retry_at<=clock_timestamp()
      and (b.lease_until is null or b.lease_until<=clock_timestamp())
    order by b.retry_at,b.received_at limit 5 for update skip locked
  ), claimed as (
    update nuet_private.billing_events b set processing_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes',
      tries=b.tries+1 from due where b.id=due.id returning b.id,b.processing_token,b.resource_kind,b.resource_ref
  )
  select nuet_private.success(coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb)) from claimed
$$;

create function nuet_api.dodo_event_retry(receipt uuid,token uuid,issue text,terminal boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if issue is null or issue !~ '^[A-Z_]{3,40}$' then return nuet_private.failure('VALIDATION_ERROR'); end if;
  update nuet_private.billing_events b set processing_token=null,lease_until=null,sanitized_error_code=issue,
    processing_state=case when terminal then 'quarantined' else 'received' end,
    retry_at=clock_timestamp()+make_interval(secs=>least(3600,30*(2^least(b.tries,7)))::integer)
    where b.id=receipt and b.provider='dodo_test' and b.processing_token=token;
  return nuet_private.success(jsonb_build_object('updated',found));
end
$$;

create function nuet_private.dodo_billing_view(actor uuid) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('enabled',nuet_private.dodo_test_allowed(actor),
    'checkout',(select jsonb_build_object('state',a.status,'id',a.id) from nuet_private.checkout_attempts a
      where a.dodo_test and a.account_id=actor order by (a.status in ('creating','uncertain','pending')) desc,a.created_at desc,a.id desc limit 1),
    'subscription',(select jsonb_build_object('status',s.provider_state,'paidThrough',s.paid_through,
      'nextBilling',s.next_billing_at,'cancelScheduled',s.cancel_at_period_end,'accessState',s.normalized_state)
      from nuet_private.subscriptions s where s.provider='dodo_test' and s.account_id=actor
      order by (s.provider_state in ('active','on_hold','pending','past_due','paused')) desc,s.last_provider_event_at desc,s.id desc limit 1),
    'payments',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.paid_at desc,recent.external_ref desc) from (
      select external_ref,amount_minor,currency,state,paid_at,refund_amount_minor from nuet_private.payment_records
      where provider='dodo_test' and account_id=actor order by paid_at desc,external_ref desc limit 30) recent),'[]'))
$$;

create function nuet_api.dodo_my_billing() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  return nuet_private.success(nuet_private.dodo_billing_view(nuet_private.active_actor()));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.dodo_admin_billing(target uuid,purpose text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if not exists(select 1 from nuet_private.user_roles r where r.account_id=actor and r.revoked_at is null and r.role in ('admin','owner'))
  then return nuet_private.failure('PERMISSION_DENIED'); end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then return nuet_private.failure('SUPPORT_MFA_REQUIRED'); end if;
  if target is null or purpose is null or length(btrim(purpose)) not between 1 and 300
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  if not exists(select 1 from nuet_private.accounts a where a.id=target and a.status in ('active','suspended'))
  then return nuet_private.failure('NOT_FOUND'); end if;
  insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id,reason)
    values(actor,'account','view_dodo_billing','dodo_test_subscription',target,btrim(purpose));
  return nuet_private.success(nuet_private.dodo_billing_view(target));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.dodo_reserve_checkout(uuid,uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_checkout_result(uuid,text,text,text) owner to nuet_dodo_owner;
alter function nuet_api.dodo_enqueue_event(text,text,text,timestamptz,text,text) owner to nuet_dodo_owner;
alter function nuet_api.dodo_claim_events(uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_event_retry(uuid,uuid,text,boolean) owner to nuet_dodo_owner;
alter function nuet_private.dodo_billing_view(uuid) owner to nuet_dodo_owner;
alter function nuet_api.dodo_my_billing() owner to nuet_dodo_owner;
alter function nuet_api.dodo_admin_billing(uuid,text) owner to nuet_dodo_owner;
revoke all on function nuet_api.dodo_reserve_checkout(uuid,uuid),nuet_api.dodo_checkout_result(uuid,text,text,text),
  nuet_api.dodo_enqueue_event(text,text,text,timestamptz,text,text),nuet_api.dodo_claim_events(uuid),
  nuet_api.dodo_event_retry(uuid,uuid,text,boolean),nuet_private.dodo_billing_view(uuid),nuet_api.dodo_my_billing(),
  nuet_api.dodo_admin_billing(uuid,text) from public,anon,authenticated,service_role;
grant execute on function nuet_api.dodo_reserve_checkout(uuid,uuid),nuet_api.dodo_checkout_result(uuid,text,text,text),
  nuet_api.dodo_enqueue_event(text,text,text,timestamptz,text,text),nuet_api.dodo_claim_events(uuid),
  nuet_api.dodo_event_retry(uuid,uuid,text,boolean) to service_role;
grant execute on function nuet_api.dodo_my_billing(),nuet_api.dodo_admin_billing(uuid,text) to authenticated;
revoke create on schema nuet_api,nuet_private from nuet_dodo_owner;
commit;
