begin;

alter table nuet_private.payment_records drop constraint payment_records_state_check,
  add constraint payment_records_state_check check (state in ('captured','refunded') or
    (provider='dodo_test' and state in ('failed','processing','cancelled','disputed','mismatch')) or
    (provider='dodo_test' and state='authorization' and amount_minor=0 and covered_through is null));

grant create on schema nuet_api to nuet_dodo_owner;
create function nuet_api.dodo_ignore_payment_authorization(receipt uuid,token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare authorization_ref text;
begin
  update nuet_private.billing_events e set processing_state='ignored',applied_at=clock_timestamp(),
    sanitized_error_code=null,processing_token=null,lease_until=null
  where e.id=receipt and e.processing_token=token and e.provider='dodo_test' and e.resource_kind='payment'
    and e.processing_state='received' and e.lease_until>clock_timestamp() returning e.resource_ref into authorization_ref;
  if not found then return nuet_private.failure('REVISION_CONFLICT'); end if;

  update nuet_private.payment_records set state='authorization'
  where provider='dodo_test' and external_ref=authorization_ref and amount_minor=0 and covered_through is null;
  return nuet_private.success(jsonb_build_object('state','ignored'));
end
$$;

alter function nuet_api.dodo_ignore_payment_authorization(uuid,uuid) owner to nuet_dodo_owner;
revoke all on function nuet_api.dodo_ignore_payment_authorization(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.dodo_ignore_payment_authorization(uuid,uuid) to service_role;
revoke create on schema nuet_api from nuet_dodo_owner;

create or replace function nuet_private.dodo_billing_view(actor uuid) returns jsonb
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
      where provider='dodo_test' and account_id=actor and state<>'authorization' order by paid_at desc,external_ref desc limit 30) recent),'[]'))
$$;

commit;
