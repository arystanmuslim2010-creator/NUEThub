import { boundedBytes, InvalidImage, maxImageBytes, sanitizePng } from "../_shared/question-png.ts";

const bucketPath = "/storage/v1/object/nuet-question-assets/";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const objectKey = "^[a-f0-9-]{36}/[a-f0-9-]{36}$";
type Envelope = { ok: boolean; data?: Record<string, unknown>; error?: { code: string } };

function config() {
  const url = Deno.env.get("SUPABASE_URL");
  const workerKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const origin = Deno.env.get("NUETHUB_PUBLIC_APP_URL") ?? "http://127.0.0.1:5173";
  return url && workerKey && publicKey ? { url, workerKey, publicKey, origin } : null;
}
type Config = NonNullable<ReturnType<typeof config>>;

async function rpc(settings: Config, name: string, args: object, actorToken?: string): Promise<Envelope> {
  const response = await fetch(new URL("/rest/v1/rpc/" + name, settings.url), {
    method: "POST",
    headers: {
      apikey: actorToken ? settings.publicKey : settings.workerKey,
      Authorization: actorToken ?? "Bearer " + settings.workerKey,
      "Content-Type": "application/json",
      "Content-Profile": "nuet_api",
    },
    body: JSON.stringify(args),
  });
  if (response.status === 401) return { ok: false, error: { code: "UNAUTHENTICATED" } };
  if (!response.ok) return { ok: false, error: { code: "TEMPORARY_UNAVAILABLE" } };
  return response.json();
}

const statusByCode: Record<string, number> = {
  UNAUTHENTICATED: 401, EMAIL_UNVERIFIED: 403, ACCOUNT_SUSPENDED: 403, PERMISSION_DENIED: 403,
  NOT_FOUND: 404, IDEMPOTENCY_CONFLICT: 409, VALIDATION_ERROR: 422, TOO_MANY_REQUESTS: 429,
};

function failure(code: string, headers: HeadersInit) {
  const status = statusByCode[code] ?? 503;
  return Response.json({ ok: false, error: {
    code, message: "The requested image operation could not be completed.", retryable: status >= 500 || status === 429,
  } }, { status, headers });
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function workerHeaders(settings: Config) {
  return { apikey: settings.workerKey, Authorization: "Bearer " + settings.workerKey };
}

async function upload(request: Request, settings: Config, bearer: string, headers: HeadersInit) {
  const actor = await rpc(settings, "admin_media_access", {}, bearer);
  if (!actor.ok) return failure(actor.error?.code ?? "TEMPORARY_UNAVAILABLE", headers);
  const body = await boundedBytes(request.body, maxImageBytes + 8192);
  const form = await new Response(body, { headers: request.headers }).formData();
  const file = form.get("file");
  const requestId = form.get("request_id");
  if (!(file instanceof File) || file.type !== "image/png" || file.size > maxImageBytes ||
    typeof requestId !== "string" || !uuid.test(requestId) || [...form.keys()].length !== 2) {
    return failure("VALIDATION_ERROR", headers);
  }
  const { bytes, width, height } = await sanitizePng(new Uint8Array(await file.arrayBuffer()));
  const digest = await sha256(bytes);
  const payload = { actor: actor.data?.account_id, request_id: requestId,
    digest_hex: digest, width, height, byte_count: bytes.length };
  let result = await rpc(settings, "question_asset_store", { ...payload, stored: false });
  if (!result.ok) return failure(result.error?.code ?? "TEMPORARY_UNAVAILABLE", headers);
  if (result.data?.state === "pending") {
    const key = result.data.storage_key;
    if (typeof key !== "string" || !new RegExp(objectKey).test(key)) return failure("TEMPORARY_UNAVAILABLE", headers);
    const written = await fetch(new URL(bucketPath + key, settings.url), {
      method: "POST",
      headers: { ...workerHeaders(settings), "Content-Type": "image/png", "x-upsert": "false", "cache-control": "no-store" },
      body: bytes,
    });
    if (!written.ok) {
      const prior = await fetch(new URL(bucketPath + key, settings.url), { headers: workerHeaders(settings) });
      if (!prior.ok || await sha256(await boundedBytes(prior.body, maxImageBytes)) !== digest) {
        return failure("TEMPORARY_UNAVAILABLE", headers);
      }
    }
    result = await rpc(settings, "question_asset_store", { ...payload, stored: true });
    if (!result.ok) return failure(result.error?.code ?? "TEMPORARY_UNAVAILABLE", headers);
  }
  return Response.json({ ok: true, data: { id: result.data?.id, width, height } }, { headers });
}

async function read(request: Request, settings: Config, bearer: string, headers: HeadersInit) {
  const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await boundedBytes(request.body, 4096)));
  if (!input || typeof input.asset_id !== "string" || !uuid.test(input.asset_id)) {
    return failure("VALIDATION_ERROR", headers);
  }
  let location: Envelope;
  if (input.scope === "practice") {
    if (typeof input.session_id !== "string" || !uuid.test(input.session_id) ||
      typeof input.item_id !== "string" || !uuid.test(input.item_id) ||
      !["prompt", "option", "explanation"].includes(input.purpose)) return failure("VALIDATION_ERROR", headers);
    location = await rpc(settings, "practice_asset_location", { asset_id: input.asset_id,
      session_id: input.session_id, item_id: input.item_id, purpose: input.purpose }, bearer);
  } else if (input.scope === "exam") {
    if (typeof input.attempt_id !== "string" || !uuid.test(input.attempt_id) ||
      typeof input.item_id !== "string" || !uuid.test(input.item_id) ||
      !["prompt", "option", "explanation"].includes(input.purpose)) return failure("VALIDATION_ERROR", headers);
    location = await rpc(settings, "exam_asset_location", { asset_id: input.asset_id,
      attempt_id: input.attempt_id, item_id: input.item_id, purpose: input.purpose }, bearer);
  } else {
    if (input.scope !== undefined || (input.revision_id !== null &&
      (typeof input.revision_id !== "string" || !uuid.test(input.revision_id)))) return failure("VALIDATION_ERROR", headers);
    location = await rpc(settings, "admin_asset_location", { asset_id: input.asset_id, revision_id: input.revision_id }, bearer);
  }
  if (!location.ok) return failure(location.error?.code ?? "TEMPORARY_UNAVAILABLE", headers);
  const key = location.data?.storage_key;
  if (typeof key !== "string" || !new RegExp(objectKey).test(key)) return failure("TEMPORARY_UNAVAILABLE", headers);
  const response = await fetch(new URL("/storage/v1/object/sign/nuet-question-assets/" + key, settings.url), {
    method: "POST",
    headers: { ...workerHeaders(settings), "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 60 }),
  });
  if (!response.ok) return failure("TEMPORARY_UNAVAILABLE", headers);
  const signed = (await response.json()).signedURL;
  if (typeof signed !== "string" || !signed.startsWith("/object/sign/nuet-question-assets/" + key + "?token=")) {
    return failure("TEMPORARY_UNAVAILABLE", headers);
  }
  return Response.json({ ok: true, data: { path: "/storage/v1" + signed, expires_in: 60 } }, { headers });
}

Deno.serve(async (request) => {
  const settings = config();
  const headers = {
    "Cache-Control": "private, no-store",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    Vary: "Origin",
  };
  if (!settings) return failure("TEMPORARY_UNAVAILABLE", headers);
  const origin = request.headers.get("origin");
  if (origin && origin !== settings.origin) return failure("PERMISSION_DENIED", headers);
  const cors = { ...headers, "Access-Control-Allow-Origin": settings.origin };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return failure("VALIDATION_ERROR", cors);
  const bearer = request.headers.get("authorization");
  if (!bearer?.startsWith("Bearer ")) return failure("UNAUTHENTICATED", cors);
  const type = request.headers.get("content-type")?.toLowerCase();
  try {
    if (type?.startsWith("multipart/form-data;")) return await upload(request, settings, bearer, cors);
    if (type?.startsWith("application/json")) return await read(request, settings, bearer, cors);
    return failure("VALIDATION_ERROR", cors);
  } catch (error) {
    return failure(error instanceof InvalidImage || error instanceof SyntaxError || error instanceof TypeError
      ? "VALIDATION_ERROR" : "TEMPORARY_UNAVAILABLE", cors);
  }
});
