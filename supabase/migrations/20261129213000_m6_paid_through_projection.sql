begin;

create or replace function nuet_private.dodo_billing_view(actor uuid) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('enabled',nuet_private.dodo_test_allowed(actor),
    'checkout',(select jsonb_build_object('state',a.status,'id',a.id) from nuet_private.checkout_attempts a
      where a.dodo_test and a.account_id=actor order by (a.status in ('creating','uncertain','pending')) desc,a.created_at desc,a.id desc limit 1),
    'subscription',(select jsonb_build_object('status',s.provider_state,
      'paidThrough',(select e.valid_until from nuet_private.entitlement_grants e where e.account_id=actor
        and e.source_type='dodo_test' and e.source_ref=s.id::text and e.revoked_at is null),
      'nextBilling',s.next_billing_at,'cancelScheduled',s.cancel_at_period_end,'accessState',s.normalized_state)
      from nuet_private.subscriptions s where s.provider='dodo_test' and s.account_id=actor
      order by (s.provider_state in ('active','on_hold','pending','past_due','paused')) desc,s.last_provider_event_at desc,s.id desc limit 1),
    'payments',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.paid_at desc,recent.external_ref desc) from (
      select external_ref,amount_minor,currency,state,paid_at,refund_amount_minor from nuet_private.payment_records
      where provider='dodo_test' and account_id=actor and state<>'authorization' order by paid_at desc,external_ref desc limit 30) recent),'[]'))
$$;

create or replace function nuet_private.access_snapshot(actor uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  now_at timestamptz := clock_timestamp();
  plan nuet_private.plan_versions := nuet_private.current_plan(actor, now_at);
  timezone_name text := nuet_private.service_timezone();
begin
  return jsonb_build_object('plan', plan.code, 'planVersionId', plan.id, 'paidThrough', (
    select max(valid_until) from nuet_private.entitlement_grants
    where account_id=actor and (source_type in ('subscription','test') or
      (source_type='dodo_test' and nuet_private.dodo_test_allowed(actor)))
      and revoked_at is null and valid_from<=now_at and valid_until>now_at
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

commit;
