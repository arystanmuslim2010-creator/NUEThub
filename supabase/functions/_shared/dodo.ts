import { failure, readPayload, uuid } from "./billing-test.ts";

export const productId = "pdt_0Nszpl7eew4DAKOUbfZ3J";
export const currency = "KZT";
export const amountMinor = 500_000;
export const providerOrigin = "https://test.dodopayments.com";
export const checkoutOrigin = "https://test.checkout.dodopayments.com";
const stagingOrigin = "https://zugrtquwhgtmksbcmnzd.supabase.co";
const id = /^[A-Za-z][A-Za-z0-9_-]{2,158}$/;
declare const Deno: { env: { get(name: string): string | undefined } };
export { failure, readPayload, uuid };

// The real TEST provider never shares credentials or a switch with the legacy fixture driver.
export function config() {
  const endpoint = Deno.env.get("SUPABASE_URL");
  const workerKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const key = Deno.env.get("DODO_PAYMENTS_API_KEY");
  const stage = Deno.env.get("DODO_PAYMENTS_ENVIRONMENT");
  const mode = Deno.env.get("NUETHUB_DODO_MODE");
  const appOrigin = Deno.env.get("NUETHUB_DODO_APP_ORIGIN") ?? "http://127.0.0.1:55179";
  const webhookKey = Deno.env.get("DODO_PAYMENTS_WEBHOOK_KEY");
  const schedulerKey = Deno.env.get("NUETHUB_DODO_RECONCILE_KEY");
  const parsed = endpoint ? new URL(endpoint) : null;
  if (!parsed || !workerKey || !anonKey || !key?.startsWith("dodo_test_") || stage !== "test_mode" ||
    Deno.env.get("DODO_PAYMENTS_PRODUCT_ID") !== productId ||
    !/^http:\/\/127\.0\.0\.1:(5173|55179)$/.test(appOrigin)) return null;
  const isolated = mode === "staging" ? parsed.origin === stagingOrigin :
    mode === "local" && ["127.0.0.1", "localhost", "kong", "supabase_kong_nuethub-local"].includes(parsed.hostname);
  return isolated ? { endpoint, workerKey, anonKey, key, appOrigin, webhookKey, schedulerKey } : null;
}

export type Config = NonNullable<ReturnType<typeof config>>;
export type Data = Record<string, any>;
export class BillingError extends Error {
  constructor(readonly code: string, readonly status = 422, readonly definitive = false) { super(code); }
}

export function response(data: unknown, headers: HeadersInit = {}, status = 200) {
  return Response.json({ ok: true, data, server_now: new Date().toISOString() },
    { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function cors(request: Request, cfg: Config) {
  // Require the origin for learner operations. SQL checks the identity allowlist independently.
  if (request.headers.get("origin") !== cfg.appOrigin) throw new BillingError("PERMISSION_DENIED", 403);
  return { "Access-Control-Allow-Origin": cfg.appOrigin, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    Vary: "Origin" };
}

export async function rpc(cfg: Config, operation: string, args: Data = {}, authorization?: string) {
  const headers = { apikey: authorization ? cfg.anonKey : cfg.workerKey,
    Authorization: authorization ?? "Bearer " + cfg.workerKey,
    "Content-Profile": "nuet_api", "Content-Type": "application/json" };
  const reply = await fetch(new URL("/rest/v1/rpc/" + operation, cfg.endpoint),
    { method: "POST", headers, body: JSON.stringify(args), signal: AbortSignal.timeout(8000) });
  if (!reply.ok) throw new BillingError("TEMPORARY_UNAVAILABLE", 503);
  const envelope = await reply.json();
  if (!envelope.ok) {
    const code = String(envelope.error?.code ?? "TEMPORARY_UNAVAILABLE");
    const status = code === "PERMISSION_DENIED" || code.endsWith("MFA_REQUIRED") ? 403 :
      code === "NOT_FOUND" ? 404 : ["REVISION_CONFLICT","IDEMPOTENCY_CONFLICT","ACTIVE_SUBSCRIPTION"].includes(code) ? 409 : 422;
    throw new BillingError(code, status);
  }
  return envelope.data;
}

export async function learner(request: Request, cfg: Config) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) throw new BillingError("UNAUTHENTICATED", 401);
  const auth = await fetch(new URL("/auth/v1/user", cfg.endpoint), {
    headers: { apikey: cfg.anonKey, Authorization: authorization }, signal: AbortSignal.timeout(8000),
  });
  if (!auth.ok) throw new BillingError("UNAUTHENTICATED", 401);
  const user = await auth.json();
  if (!uuid.test(user.id) || !user.email_confirmed_at || user.is_anonymous || typeof user.email !== "string") {
    throw new BillingError("EMAIL_UNVERIFIED", 401);
  }
  const account = await rpc(cfg, "get_me", {}, authorization);
  if (account.id !== user.id) throw new BillingError("PERMISSION_DENIED", 403);
  return { id: String(user.id), email: String(user.email), authorization };
}

export function remoteId(value: unknown, prefix?: string): string {
  if (typeof value !== "string" || !id.test(value) || (prefix && !value.startsWith(prefix))) {
    throw new BillingError("BILLING_SNAPSHOT_INVALID", 422, true);
  }
  return value;
}

export function providerInterval(value: unknown): string {
  return typeof value === "string" ? value.toLowerCase() : "";
}

export function hostedUrl(value: unknown, kind: "checkout" | "portal"): string {
  const parsed = typeof value === "string" ? URL.parse(value) : null;
  const allowed = kind === "checkout" ? [checkoutOrigin] :
    ["https://test.customer.dodopayments.com","https://test.portal.dodopayments.com",checkoutOrigin];
  if (!parsed || !allowed.includes(parsed.origin) || parsed.username || parsed.password) {
    throw new BillingError("BILLING_PROVIDER_URL", 502);
  }
  return parsed.href;
}

export class DodoProvider {
  constructor(private readonly key: string, private readonly request = fetch) {}

  async call(path: string, method = "GET", body?: Data): Promise<Data> {
    const url = new URL(path, providerOrigin);
    if (url.origin !== providerOrigin) throw new BillingError("PAYMENT_NOT_CONFIGURED", 503);
    let result: Response;
    try {
      result = await this.request(url, { method, redirect: "error",
        headers: { Authorization: "Bearer " + this.key, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(7500) });
    } catch { throw new BillingError("PROVIDER_UNAVAILABLE", 503); }
    if (!result.ok) {
      if (result.status === 404 && method === "GET") throw new BillingError("PROVIDER_NOT_FOUND", 503);
      // Only explicit input rejection proves a checkout POST created nothing. Timeouts and server errors are ambiguous.
      if ([400,401,403,404,422].includes(result.status)) throw new BillingError("PROVIDER_REJECTED", 422, true);
      throw new BillingError("PROVIDER_UNAVAILABLE", 503);
    }
    if (result.status === 204) return {};
    try { return await result.json(); }
    catch { throw new BillingError("PROVIDER_UNAVAILABLE",503); }
  }

  async product(): Promise<string> {
    const product = await this.call("/products/" + productId);
    const price = product.price;
    const term = providerInterval(price?.subscription_period_interval);
    const months = term === "year" ? Number(price.subscription_period_count) * 12 :
      term === "month" ? Number(price.subscription_period_count) : 0;
    if (product.product_id !== productId || product.is_recurring !== true || product.archived ||
      price?.currency !== currency || price?.price !== amountMinor || price.tax_inclusive !== true ||
      price.payment_frequency_count !== 1 || providerInterval(price.payment_frequency_interval) !== "month" ||
      !Number.isSafeInteger(months) || months <= 1 ||
      Number(price.trial_period_days ?? 0) !== 0 || Number(price.discount_bps ?? price.discount ?? 0) !== 0 || price.purchasing_power_parity) {
      throw new BillingError("BILLING_OFFER_MISMATCH", 422, true);
    }
    return remoteId(product.business_id,"bus_");
  }

  async quote(input: Data) {
    const quote = await this.call("/checkouts/preview","POST",input);
    if (quote.currency !== currency || quote.total_price !== amountMinor || quote.current_breakup?.total_amount !== amountMinor ||
      quote.recurring_breakup?.total_amount !== amountMinor || quote.payment_method_required !== true) {
      throw new BillingError("BILLING_OFFER_MISMATCH", 422, true);
    }
  }

  async checkout(input: Data) {
    const created = await this.call("/checkouts","POST",input);
    return { session: remoteId(created.session_id,"cks_"), url: hostedUrl(created.checkout_url,"checkout") };
  }
}

export function checkoutInput(actor: string, email: string, origin: string, checkoutId?: string, customer?: string) {
  const destination = origin + "/workspace/profile?billing=return";
  return {
    product_cart: [{ product_id: productId, quantity: 1 }], billing_currency: currency,
    billing_address: { country: "KZ" }, subscription_data: { trial_period_days: 0 },
    customer: customer ? { customer_id: remoteId(customer,"cus_") } : { email },
    feature_flags: { allow_currency_selection: false, allow_discount_code: false,
      allow_customer_editing_email: false, allow_customer_editing_country: false },
    return_url: destination, cancel_url: destination,
    ...(checkoutId && { metadata: { nuet_account_id: actor, nuet_checkout_id: checkoutId, nuet_mode: "test_mode" } }),
  };
}
