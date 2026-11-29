declare const Deno: { env: { get(name: string): string | undefined } };

export function testBillingConfig() {
  const mode = Deno.env.get("NUETHUB_TEST_BILLING_MODE");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const workerKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !workerKey || !publishableKey) return null;
  const url = new URL(supabaseUrl);
  const localHosts = ["127.0.0.1", "localhost", "kong", "supabase_kong_nuethub-local"];
  if ((mode !== "local" || !localHosts.includes(url.hostname)) &&
      (mode !== "staging" || url.origin !== "https://zugrtquwhgtmksbcmnzd.supabase.co")) return null;
  return { supabaseUrl, workerKey, publishableKey };
}

export function failure(code: string, status: number, headers: HeadersInit = {}) {
  return Response.json({
    ok: false, error: { code, message: "The TEST billing operation could not be completed.", retryable: status >= 500 },
    server_now: new Date().toISOString(),
  }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function readPayload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing request body");
  const buffer = new Uint8Array(16_384);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      await reader.cancel();
      throw new Error("Request body too large");
    }
    buffer.set(value, length);
    length += value.length;
  }
  return buffer.subarray(0, length);
}

export async function workerRpc(
  config: NonNullable<ReturnType<typeof testBillingConfig>>,
  operation: "billing_test_checkout" | "billing_test_event",
  args: Record<string, unknown>,
  headers: HeadersInit = {},
) {
  const result = await fetch(new URL(`/rest/v1/rpc/${operation}`, config.supabaseUrl), {
    method: "POST",
    headers: {
      apikey: config.workerKey,
      Authorization: `Bearer ${config.workerKey}`,
      "Content-Type": "application/json",
      "Content-Profile": "nuet_api",
    },
    body: JSON.stringify(args),
  });
  if (!result.ok) return failure("TEMPORARY_UNAVAILABLE", 503, headers);
  const envelope = await result.json();
  const status = envelope.ok ? 200
    : envelope.error?.code === "PAYMENT_NOT_CONFIGURED" ? 503
      : envelope.error?.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
  return Response.json(envelope, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
