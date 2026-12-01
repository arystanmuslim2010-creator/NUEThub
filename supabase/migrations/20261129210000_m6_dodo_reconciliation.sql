begin;
grant create on schema nuet_api to nuet_dodo_owner;

create function nuet_api.dodo_apply_snapshot(receipt uuid,token uuid,snapshot jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  job nuet_private.billing_events;
  checkout nuet_private.checkout_attempts;
  offer nuet_private.billing_offers;
  subscription nuet_private.subscriptions;
  payment nuet_private.payment_records;
  paid nuet_private.payment_records;
  latest nuet_private.payment_records;
  actor uuid:=(snapshot->>'accountId')::uuid;
  provider_status text:=snapshot->>'state';
  requested_customer text:=snapshot->>'customer';
  subscription_ref text:=snapshot->>'subscription';
  period_from timestamptz:=(snapshot->>'periodFrom')::timestamptz;
  period_end timestamptz:=(snapshot->>'periodEnd')::timestamptz;
  request_started timestamptz;
  row jsonb;
  adjustment jsonb;
  covered boolean;
  covered_from timestamptz;
  covered_through timestamptz;
  pay_state text;
  refund_total bigint;
  disputed boolean;
  invalid_charge boolean:=false;
begin
  select * into job from nuet_private.billing_events e where e.id=receipt and e.processing_token=token
    and e.provider='dodo_test' and e.processing_state='received' and e.lease_until>clock_timestamp() for update;
  if not found then return nuet_private.failure('REVISION_CONFLICT'); end if;
  request_started:=job.lease_until-interval '3 minutes';
  if actor is null or not nuet_private.dodo_test_allowed(actor) or requested_customer is null
    or requested_customer !~ '^cus_[A-Za-z0-9_-]{1,120}$' or subscription_ref is null
    or subscription_ref !~ '^sub_[A-Za-z0-9_-]{1,120}$'
    or provider_status is null or provider_status not in ('pending','active','on_hold','paused','cancelled','failed','expired','past_due')
    or period_from is null or period_end is null or not isfinite(period_from) or not isfinite(period_end)
    or jsonb_typeof(snapshot->'payments') is distinct from 'array' or jsonb_array_length(snapshot->'payments')>80
  then return nuet_private.failure('VALIDATION_ERROR'); end if;

  perform pg_advisory_xact_lock(hashtextextended('nuet:account:'||actor::text,0));
  select * into checkout from nuet_private.checkout_attempts c
    where c.id=(snapshot->>'checkoutId')::uuid and c.account_id=actor and c.dodo_test for update;
  select * into offer from nuet_private.billing_offers o where o.id=checkout.offer_id and o.provider='dodo_test';
  if checkout.id is null or offer.id is null or offer.provider_price_ref is distinct from snapshot->>'product'
    or offer.currency is distinct from snapshot->>'currency'
    or not exists(select 1 from nuet_private.accounts a where a.id=actor and a.status='active')
  then return nuet_private.failure('BILLING_ASSOCIATION'); end if;
  select * into subscription from nuet_private.subscriptions s where s.provider='dodo_test' and s.external_ref=subscription_ref for update;
  if subscription.id is not null and (subscription.account_id<>actor or subscription.offer_id<>offer.id)
  then return nuet_private.failure('BILLING_ASSOCIATION'); end if;
  if subscription.snapshot_started_at>request_started then
    update nuet_private.billing_events set processing_state='ignored',applied_at=clock_timestamp(),
      lease_until=null,processing_token=null where id=receipt;
    return nuet_private.success(jsonb_build_object('state','ignored'));
  end if;

  insert into nuet_private.provider_customers(account_id,provider,customer_ref)
    values(actor,'dodo_test',requested_customer) on conflict do nothing;
  if not exists(select 1 from nuet_private.provider_customers c
    where c.account_id=actor and c.provider='dodo_test' and c.customer_ref=requested_customer)
  then raise exception using errcode='NX001',message='BILLING_ASSOCIATION'; end if;
  if subscription.id is null then
    if exists(select 1 from nuet_private.subscriptions s where s.provider='dodo_test' and s.account_id=actor
      and s.provider_state in ('pending','active','on_hold','past_due','paused')) then
      raise exception using errcode='NX001',message='DUPLICATE_SUBSCRIPTION';
    end if;
    insert into nuet_private.subscriptions(account_id,provider,provider_subscription_ref,external_ref,offer_id,
      provider_state,normalized_state,last_provider_event_at,normalized_revision,snapshot_started_at)
      values(actor,'dodo_test',gen_random_uuid(),subscription_ref,offer.id,provider_status,'past_due',
        job.provider_created_at,1,request_started) returning * into subscription;
  end if;
  for row in select value from jsonb_array_elements(snapshot->'payments') loop
    if row->>'id' is null or row->>'id' !~ '^pay_[A-Za-z0-9_-]{1,120}$'
      or row->>'state' is null or row->>'state' not in ('succeeded','failed','processing','cancelled')
      or jsonb_typeof(row->'adjustments') is distinct from 'array'
      or (row->>'amount')::bigint<0 or (row->>'createdAt')::timestamptz>clock_timestamp()+interval '5 minutes'
    then raise exception using errcode='NX001',message='BILLING_SNAPSHOT_INVALID'; end if;
    if checkout.external_session_ref is not null and row->>'checkoutSession' is not null
      and checkout.external_session_ref<>row->>'checkoutSession'
    then raise exception using errcode='NX001',message='BILLING_ASSOCIATION'; end if;
    select * into payment from nuet_private.payment_records p where p.provider='dodo_test' and p.external_ref=row->>'id';
    if payment.id is not null and (payment.account_id<>actor or payment.subscription_id<>subscription.id)
      then raise exception using errcode='NX001',message='BILLING_ASSOCIATION'; end if;
    pay_state:=row->>'state';
    covered:=false;
    covered_from:=(row->>'coveredFrom')::timestamptz;
    covered_through:=(row->>'coveredThrough')::timestamptz;
    if pay_state='succeeded' then
      if (row->>'amount')::bigint is distinct from offer.amount_minor or row->>'currency' is distinct from offer.currency then
        pay_state:='mismatch';
        invalid_charge:=true;
      else
        pay_state:='captured';
        covered:=covered_from is not null and covered_through is not null and isfinite(covered_from)
          and isfinite(covered_through) and covered_through>covered_from;
      end if;
    end if;
    insert into nuet_private.payment_records(account_id,provider,provider_payment_ref,external_ref,subscription_id,offer_id,
      amount_minor,currency,state,paid_at,covered_from,covered_through)
      values(actor,'dodo_test',gen_random_uuid(),row->>'id',subscription.id,offer.id,(row->>'amount')::bigint,
        row->>'currency',pay_state,(row->>'createdAt')::timestamptz,case when covered then covered_from end,case when covered then covered_through end)
    on conflict (external_ref) where provider='dodo_test' do update set state=excluded.state,subscription_id=excluded.subscription_id,
      amount_minor=excluded.amount_minor,currency=excluded.currency,
      refund_amount_minor=least(payment_records.refund_amount_minor,excluded.amount_minor),
      covered_from=coalesce(payment_records.covered_from,excluded.covered_from),
      covered_through=coalesce(payment_records.covered_through,excluded.covered_through)
      where payment_records.account_id=excluded.account_id
        and (payment_records.subscription_id is null or payment_records.subscription_id=excluded.subscription_id) returning * into payment;
    if payment.id is null then raise exception using errcode='NX001',message='BILLING_ASSOCIATION'; end if;
    for adjustment in select value from jsonb_array_elements(row->'adjustments') loop
      if adjustment->>'id' is null or adjustment->>'kind' not in ('refund','dispute')
        or adjustment->>'state' is null or adjustment->>'currency' is distinct from offer.currency
        or (adjustment->>'amount')::bigint not between 0 and payment.amount_minor
        then raise exception using errcode='NX001',message='BILLING_SNAPSHOT_INVALID'; end if;
      insert into nuet_private.dodo_adjustments(external_ref,payment_id,kind,state,amount_minor,currency,observed_at)
        values(adjustment->>'id',payment.id,adjustment->>'kind',adjustment->>'state',(adjustment->>'amount')::bigint,
          adjustment->>'currency',request_started)
      on conflict(external_ref) do update set state=excluded.state,amount_minor=excluded.amount_minor,observed_at=excluded.observed_at
        where dodo_adjustments.payment_id=excluded.payment_id and dodo_adjustments.kind=excluded.kind
          and dodo_adjustments.observed_at<=excluded.observed_at;
      if not found then raise exception using errcode='NX001',message='BILLING_ASSOCIATION'; end if;
    end loop;
    select least(payment.amount_minor,coalesce(sum(a.amount_minor) filter(where a.kind='refund' and a.state='succeeded'),0)),
      coalesce(bool_or(a.kind='dispute' and a.state in
        ('dispute_opened','dispute_challenged','dispute_accepted','dispute_expired','dispute_lost')),false)
      into refund_total,disputed from nuet_private.dodo_adjustments a where a.payment_id=payment.id;
    update nuet_private.payment_records p set refund_amount_minor=refund_total,state=case
      when pay_state<>'captured' then pay_state
      when refund_total>=payment.amount_minor then 'refunded'
      when disputed then 'disputed' else 'captured' end where p.id=payment.id;
  end loop;

  select * into paid from nuet_private.payment_records p where p.subscription_id=subscription.id and p.state='captured'
    and (provider_status not in ('pending','failed') or exists (
      select 1 from nuet_private.entitlement_grants e where e.source_type='dodo_test' and e.source_ref=subscription.id::text))
    and p.covered_from<=clock_timestamp() and p.covered_through>clock_timestamp()
    order by p.covered_through desc,p.paid_at desc limit 1;
  select * into latest from nuet_private.payment_records p where p.subscription_id=subscription.id and p.covered_from is not null
    order by p.covered_through desc,p.paid_at desc limit 1;
  update nuet_private.subscriptions s set provider_state=provider_status,
    normalized_state=case when paid.id is not null then 'active'
      when latest.state in ('refunded','disputed') then 'revoked' else 'past_due' end,
    paid_from=latest.covered_from,paid_through=latest.covered_through,next_billing_at=period_end,
    cancel_at_period_end=(snapshot->>'cancelScheduled')::boolean,
    last_provider_event_at=greatest(s.last_provider_event_at,job.provider_created_at),
    snapshot_started_at=request_started,normalized_revision=s.normalized_revision+1 where s.id=subscription.id;
  if paid.id is not null then
    insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
      values(actor,'dodo_test',subscription.id::text,'premium',paid.covered_from,paid.covered_through)
    on conflict(source_type,source_ref) do update set valid_from=excluded.valid_from,valid_until=excluded.valid_until,revoked_at=null;
  else
    update nuet_private.entitlement_grants g set revoked_at=clock_timestamp()
      where g.source_type='dodo_test' and g.source_ref=subscription.id::text and g.revoked_at is null
        and latest.state in ('refunded','disputed');
  end if;
  if latest.id is not null or provider_status in ('cancelled','expired') then
    update nuet_private.checkout_attempts c set status='active',hosted_url=null where c.id=checkout.id;
  elsif provider_status='failed' and exists (
    select 1 from nuet_private.payment_records p where p.subscription_id=subscription.id and p.state in ('failed','cancelled')
  ) then
    update nuet_private.checkout_attempts c set status='failed',hosted_url=null where c.id=checkout.id and c.status<>'active';
  end if;
  update nuet_private.billing_events set processing_state=case when invalid_charge then 'quarantined' else 'applied' end,
    sanitized_error_code=case when invalid_charge then 'AMOUNT_OR_CURRENCY_MISMATCH' end,applied_at=clock_timestamp(),
    processing_token=null,lease_until=null where id=receipt;
  insert into nuet_private.audit_logs(actor_kind,action,resource_kind,resource_id,redacted_before_after)
    values('system','subscription_reconciled','dodo_test_subscription',subscription.id,
      jsonb_build_object('receipt',receipt,'providerStatus',provider_status,'paidThrough',latest.covered_through));
  return nuet_private.success(jsonb_build_object('state',case when invalid_charge then 'quarantined' else 'applied' end));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
  when data_exception or check_violation then return nuet_private.failure('BILLING_SNAPSHOT_INVALID');
end
$$;

alter function nuet_api.dodo_apply_snapshot(uuid,uuid,jsonb) owner to nuet_dodo_owner;
revoke all on function nuet_api.dodo_apply_snapshot(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function nuet_api.dodo_apply_snapshot(uuid,uuid,jsonb) to service_role;
revoke create on schema nuet_api from nuet_dodo_owner;
commit;
