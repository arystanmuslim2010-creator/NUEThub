import { failure, readPayload, testBillingConfig, uuid, workerRpc } from "../_shared/billing-test.ts";

const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const signedTypes = new Set(["paid", "failed", "cancel_at_period_end", "refund"]);

Deno.serve(async (request) => {
  const config = testBillingConfig();
  const signingSecret = Deno.env.get("NUETHUB_TEST_BILLING_SIGNING_KEY");
  if (!config || !signingSecret || signingSecret.length < 32) return failure("PAYMENT_NOT_CONFIGURED", 503);
  if (request.method !== "POST") return failure("VALIDATION_ERROR", 405);
  const stamp = request.headers.get("x-nuet-test-timestamp") ?? "";
  const signature = request.headers.get("x-nuet-test-signature") ?? "";
  if (!/^\d{10}$/.test(stamp) || !/^[a-f0-9]{64}$/.test(signature) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return failure("PERMISSION_DENIED", 403);
  let payload: Uint8Array;
  try { payload = await readPayload(request); } catch { return failure("VALIDATION_ERROR", 422); }
  const prefix = encoder.encode(stamp + ".");
  const message = new Uint8Array(prefix.length + payload.length);
  message.set(prefix);
  message.set(payload, prefix.length);
  const key = await crypto.subtle.importKey("raw", encoder.encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const expected = Uint8Array.from(signature.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16));
  if (!await crypto.subtle.verify("HMAC", key, expected, message)) return failure("PERMISSION_DENIED", 403);

  let event;
  try { event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload)); }
  catch { return failure("VALIDATION_ERROR", 422); }
  if (!event || ![event.event_id, event.session_ref, event.offer_id].every((value) => typeof value === "string" && uuid.test(value)) ||
    typeof event.customer_ref !== "string" || event.customer_ref.length > 100 ||
    typeof event.currency !== "string" || !/^[A-Z]{3}$/.test(event.currency) ||
    !Number.isSafeInteger(event.amount_minor) || event.amount_minor < 0 ||
    !Number.isSafeInteger(event.revision) || event.revision < 1 ||
    !signedTypes.has(event.event_type) ||
    ![event.occurred_at, event.paid_from, event.paid_through].every((value) =>
      typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value)))) {
    return failure("VALIDATION_ERROR", 422);
  }
  try {
    return await workerRpc(config, "billing_test_event", {
      event_id: event.event_id, event_hash: hex(await crypto.subtle.digest("SHA-256", payload)),
      session_ref: event.session_ref, offer_id: event.offer_id, customer_ref: event.customer_ref,
      currency: event.currency, amount_minor: event.amount_minor, revision: event.revision,
      occurred_at: event.occurred_at, paid_from: event.paid_from, paid_through: event.paid_through, event_type: event.event_type,
    });
  } catch {
    return failure("TEMPORARY_UNAVAILABLE", 503);
  }
});
