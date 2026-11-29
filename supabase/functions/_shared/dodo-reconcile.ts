import { BillingError, currency, DodoProvider, productId, providerInterval, remoteId, rpc, uuid, type Config, type Data } from "./dodo.ts";
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };

export const events = {
  payment: ["succeeded","failed","processing","cancelled"],
  subscription: ["active","updated","past_due","on_hold","paused","unpaused","renewed","plan_changed",
    "update_payment_method","cancelled","failed","expired"],
  refund: ["succeeded","failed"],
  dispute: ["opened","challenged","accepted","cancelled","expired","won","lost"],
} as const;

export type Resource = keyof typeof events;
const fields = { payment: "payment_id", subscription: "subscription_id", refund: "refund_id", dispute: "dispute_id" } as const;
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o,key);

export function eventResource(event: Data) {
  const parts = typeof event.type === "string" ? event.type.split(".") : [];
  if (parts.length!==2 || !own(events,parts[0]) || !(events[parts[0] as Resource] as readonly string[]).includes(parts[1])) return null;
  const kind = parts[0] as Resource;
  const payloadType = kind[0].toUpperCase() + kind.slice(1);
  if (event.data?.payload_type !== payloadType) throw new BillingError("WEBHOOK_SCHEMA",422,true);
  return { kind, id: remoteId(event.data[fields[kind]]) };
}

function association(record: Data) {
  const metadata = record.metadata;
  if (metadata?.nuet_mode !== "test_mode" || !uuid.test(metadata.nuet_account_id) || !uuid.test(metadata.nuet_checkout_id)) {
    throw new BillingError("BILLING_ASSOCIATION",422,true);
  }
  return { accountId: metadata.nuet_account_id, checkoutId: metadata.nuet_checkout_id };
}

function validateBusiness(object: Data, business: string) {
  if (object.business_id !== business) throw new BillingError("WRONG_BUSINESS",422,true);
}

function paymentIds(payment: Data): string[] {
  if (typeof payment.subscription_id === "string" && !Array.isArray(payment.subscription_ids)) return [payment.subscription_id];
  return Array.isArray(payment.subscription_ids) ? payment.subscription_ids : [];
}

export function paymentMethodAuthorization(payment: Data) {
  return payment.is_update_payment_method === true && payment.total_amount === 0 &&
    (payment.service_periods == null || (Array.isArray(payment.service_periods) && payment.service_periods.length === 0));
}

export function refundCoverage(refund: Data, payment: Data) {
  // The dashboard can mark the final remainder as a full refund. Keep its exact amount in the payment currency.
  if (refund.currency === payment.currency && Number.isSafeInteger(refund.amount)) {
    return { amount:refund.amount,currency:refund.currency };
  }
  // A full refund may return a settlement-currency amount instead.
  if (refund.is_partial === false) return { amount:payment.total_amount,currency:payment.currency };
  return { amount:refund.amount,currency:refund.currency ?? payment.currency };
}

function normalizedPayment(payment: Data, subscription?: string) {
  const state = ["succeeded","failed","cancelled"].includes(payment.status) ? payment.status : "processing";
  const periods: Data[] = Array.isArray(payment.service_periods)
    ? payment.service_periods.filter((row: Data) => row.subscription_id === subscription &&
      Number(row.proration_factor) === 1) : [];
  if (periods.length > 1) throw new BillingError("BILLING_SNAPSHOT_INVALID",422,true);
  const service = periods[0];
  return {
    id: remoteId(payment.payment_id,"pay_"), state, amount: payment.total_amount, currency: payment.currency,
    createdAt: payment.created_at, coveredFrom: service?.starts_at, coveredThrough: service?.ends_at,
    checkoutSession: payment.checkout_session_id,
    adjustments: [] as Data[],
  };
}

async function paymentSnapshot(provider: DodoProvider, payment: Data, subscription: string, business: string) {
  validateBusiness(payment,business);
  if (paymentIds(payment).length !== 1 || paymentIds(payment)[0] !== subscription) {
    throw new BillingError("BILLING_ASSOCIATION",422,true);
  }
  if (paymentMethodAuthorization(payment)) return null;
  const record = normalizedPayment(payment,subscription);
  for (const refund of payment.refunds ?? []) {
    validateBusiness(refund,business);
    if (refund.payment_id !== payment.payment_id) throw new BillingError("BILLING_ASSOCIATION",422,true);
    record.adjustments.push({ id: remoteId(refund.refund_id),kind:"refund",state:refund.status,...refundCoverage(refund,payment) });
  }
  for (const dispute of payment.disputes ?? []) {
    validateBusiness(dispute,business);
    if (dispute.payment_id !== payment.payment_id) throw new BillingError("BILLING_ASSOCIATION",422,true);
    record.adjustments.push({ id: remoteId(dispute.dispute_id),kind:"dispute",state:dispute.dispute_status,
      amount: Number(dispute.amount),currency:dispute.currency });
  }
  return record;
}

type Job = { id: string; processing_token: string; resource_kind: Resource; resource_ref: string };

async function applyJob(cfg: Config, provider: DodoProvider, business: string, job: Job) {
  const receipt = job.id;
  const token = job.processing_token;
  const prefix = job.resource_kind === "subscription" ? "sub_" : undefined;
  const resourceId = remoteId(job.resource_ref,prefix);
  let subscriptionId = resourceId;
  let matchingPayment: Data | null = null;
  if (job.resource_kind !== "subscription") {
    let paymentId = resourceId;
    if (job.resource_kind !== "payment") {
      const adjustment = await provider.call("/" + job.resource_kind + "s/" + resourceId);
      validateBusiness(adjustment,business);
      if (adjustment[fields[job.resource_kind]] !== resourceId) throw new BillingError("BILLING_ASSOCIATION",422,true);
      paymentId = remoteId(adjustment.payment_id,"pay_");
    }
    matchingPayment = await provider.call("/payments/" + paymentId);
    validateBusiness(matchingPayment,business);
    if (matchingPayment.payment_id !== paymentId) throw new BillingError("BILLING_ASSOCIATION",422,true);
    if (job.resource_kind === "payment" && paymentMethodAuthorization(matchingPayment)) {
      return await rpc(cfg,"dodo_ignore_payment_authorization",{ receipt,token });
    }
    const ids = paymentIds(matchingPayment);
    if (!ids.length) {
      if (job.resource_kind !== "payment" || matchingPayment.status === "succeeded") throw new BillingError("PAYMENT_PENDING_ASSOCIATION",503);
      const details = { ...association(matchingPayment), ...normalizedPayment(matchingPayment), session: matchingPayment.checkout_session_id };
      return await rpc(cfg,"dodo_record_unattached_payment",{ receipt,token,details });
    }
    if (ids.length !== 1) throw new BillingError("BILLING_ASSOCIATION",422,true);
    subscriptionId = remoteId(ids[0],"sub_");
  }
  const subscription = await provider.call("/subscriptions/" + subscriptionId);
  if (subscription.subscription_id !== subscriptionId || subscription.product_id !== productId ||
    subscription.quantity !== 1 || subscription.tax_inclusive !== true ||
    subscription.payment_frequency_count !== 1 || providerInterval(subscription.payment_frequency_interval) !== "month") {
    throw new BillingError("BILLING_ASSOCIATION",422,true);
  }
  const reference = association(subscription);
  const customer = remoteId(subscription.customer?.customer_id,"cus_");
  const list = await provider.call("/payments?" + new URLSearchParams({ subscription_id: subscriptionId,page_size: "12" }));
  if (!Array.isArray(list.items)) throw new BillingError("BILLING_SNAPSHOT_INVALID",502);
  const candidates = new Set<string>(list.items.slice(0,12).map((row: Data) => remoteId(row.payment_id,"pay_")));
  if (matchingPayment) candidates.add(matchingPayment.payment_id);
  const payments = await Promise.all([...candidates].map(async (paymentId) => {
    const payment = matchingPayment?.payment_id === paymentId ? matchingPayment : await provider.call("/payments/" + paymentId);
    if (payment.payment_id !== paymentId || payment.customer?.customer_id !== customer) throw new BillingError("BILLING_ASSOCIATION",422,true);
    return await paymentSnapshot(provider,payment,subscriptionId,business);
  }));
  // Dodo can report a different currency on Subscription than on Product and Payment.
  // The pinned offer supplies the currency here. SQL verifies each settled Payment independently.
  const snapshot = { ...reference, customer,subscription:subscriptionId,product:subscription.product_id,
    state:subscription.status,currency,periodFrom:subscription.previous_billing_date,
    periodEnd:subscription.next_billing_date,cancelScheduled:subscription.cancel_at_next_billing_date,
    payments:payments.filter((payment)=>payment!==null) };
  return await rpc(cfg,"dodo_apply_snapshot",{ receipt,token,snapshot });
}

export async function reconcile(cfg: Config, onlyId?: string) {
  const provider = new DodoProvider(cfg.key);
  const business = await provider.product();
  const jobs = await rpc(cfg,"dodo_claim_events",onlyId ? { only_id:onlyId } : {}) as Job[];
  await Promise.all(jobs.map(async (job) => {
    try { await applyJob(cfg,provider,business,job); }
    catch (error) {
      const issue = error instanceof BillingError ? error.code : "PROVIDER_UNAVAILABLE";
      const terminal = error instanceof BillingError && (error.definitive ||
        ["BILLING_ASSOCIATION","BILLING_SNAPSHOT_INVALID","DUPLICATE_SUBSCRIPTION"].includes(issue));
      await rpc(cfg,"dodo_event_retry",{ receipt:job.id,token:job.processing_token,issue,terminal });
    }
  }));
  return jobs.length;
}

export async function scheduleReconciliation(cfg: Config,actor?: string) {
  await rpc(cfg,"dodo_reconcile_seed",actor ? { actor } : {});
  const provider = new DodoProvider(cfg.key);
  const pending = await rpc(cfg,"dodo_pending_checkouts",actor ? { actor } : {}) as Data[];
  await Promise.allSettled(pending.map(async (attempt) => {
    const id = remoteId(attempt.external_session_ref,"cks_");
    const state = await provider.call("/checkouts/"+id);
    if (state.id !== id || !state.payment_id) return;
    const paymentId = remoteId(state.payment_id,"pay_");
    const reference = "recover_"+paymentId+"_"+Math.floor(Date.now()/900_000);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(reference))),
      (byte)=>byte.toString(16).padStart(2,"0")).join("");
    await rpc(cfg,"dodo_enqueue_event",{
      event_ref:reference,event_hash:hash,event_type:"payment.reconcile",event_time:new Date().toISOString(),
      object_kind:"payment",object_ref:paymentId,
    });
  }));
  return await reconcile(cfg);
}

export function inBackground(task: Promise<unknown>) {
  // The receipt or payment reference is already durable before the background work starts.
  const guarded = task.catch(() => { /* A later reconciliation run retries the durable receipt. */ });
  EdgeRuntime.waitUntil(guarded);
}
