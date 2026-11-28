import { failure, readPayload, testBillingConfig, uuid, workerRpc } from "../_shared/billing-test.ts";

Deno.serve(async (request) => {
  const config = testBillingConfig();
  if (!config) return failure("PAYMENT_NOT_CONFIGURED", 503);
  const origin = request.headers.get("origin");
  const permitted = Deno.env.get("NUETHUB_PUBLIC_APP_URL") ?? "http://127.0.0.1:5173";
  if (origin && origin !== permitted) return failure("PERMISSION_DENIED", 403);
  const headers = {
    "Access-Control-Allow-Origin": permitted,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    Vary: "Origin",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return failure("VALIDATION_ERROR", 405, headers);
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return failure("UNAUTHENTICATED", 401, headers);
  try {
    const auth = await fetch(new URL("/auth/v1/user", config.supabaseUrl), {
      headers: { apikey: config.publishableKey, Authorization: authorization },
    });
    if (!auth.ok) return failure("UNAUTHENTICATED", 401, headers);
    const user = await auth.json();
    if (!user.email_confirmed_at || user.is_anonymous) return failure("EMAIL_UNVERIFIED", 401, headers);
    const account = await fetch(new URL("/rest/v1/rpc/get_me", config.supabaseUrl), {
      method: "POST",
      headers: { apikey: config.publishableKey, Authorization: authorization, "Content-Profile": "nuet_api",
        "Content-Type": "application/json" },
      body: "{}",
    });
    if (!account.ok) return failure("UNAUTHENTICATED", 401, headers);
    const access = await account.json();
    if (!access.ok || access.data?.id !== user.id) return failure("PERMISSION_DENIED", 403, headers);

    const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readPayload(request)));
    if (!input || typeof input.offer_id !== "string" || !uuid.test(input.offer_id) ||
      typeof input.request_id !== "string" || !uuid.test(input.request_id) ||
      !Number.isSafeInteger(input.expected_offer_version) || input.expected_offer_version < 1) {
      return failure("VALIDATION_ERROR", 422, headers);
    }
    return await workerRpc(config, "billing_test_checkout", {
      actor: user.id,
      offer: input.offer_id,
      expected_offer_version: input.expected_offer_version,
      request_id: input.request_id,
    }, headers);
  } catch (cause) {
    return cause instanceof SyntaxError || cause instanceof TypeError
      ? failure("VALIDATION_ERROR", 422, headers) : failure("TEMPORARY_UNAVAILABLE", 503, headers);
  }
});
