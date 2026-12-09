import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";

const isolate = process.env.NUETHUB_QA_ISOLATE === "auth";
const api = "http://127.0.0.1:" + (isolate ? 55821 : 55421);
const mailpit = "http://127.0.0.1:" + (isolate ? 55824 : 55424);
const redirect = "http://127.0.0.1:" + (isolate ? 55208 : 5173) + "/workspace/auth/callback";
const database = isolate ? "supabase_db_nuethub-auth-qa" : "supabase_db_nuethub-local";
const key = process.env.NUETHUB_TEST_PUBLISHABLE_KEY;
assert(key, "Set NUETHUB_TEST_PUBLISHABLE_KEY to the local publishable key");

function client() {
  return createClient(api, key, {
    db: { schema: "nuet_api" },
    auth: { flowType: "pkce", detectSessionInUrl: false, autoRefreshToken: false },
  });
}

async function emailCode(address, mode) {
  const search = new URL("/api/v1/search", mailpit);
  search.searchParams.set("query", `to:${address}`);
  const type = mode === "recovery" ? "recovery" : "signup";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(search);
    assert(response.ok, "Local Mailpit search failed");
    const { messages } = await response.json();
    for (const message of messages) {
      const body = await fetch(`${mailpit}/api/v1/message/${encodeURIComponent(message.ID)}`);
      assert(body.ok, "Could not read the local confirmation email");
      const { HTML, Text } = await body.json();
      const links = (HTML + " " + Text).replaceAll("&amp;", "&").match(/https?:\/\/[^\s"'<>]+/g) ?? [];
      for (const href of links) {
        const verify = new URL(href);
        if (mode === "signup" && verify.origin === new URL(redirect).origin && verify.pathname === "/workspace/auth/confirm") {
          const token = new URLSearchParams(verify.hash.slice(1)).get("token_hash");
          if (token) return { token };
        }
        if (verify.origin !== api || verify.pathname !== "/auth/v1/verify" || verify.searchParams.get("type") !== type) continue;
        const result = await fetch(verify, { redirect: "manual" });
        assert.equal(result.status, 303, "Auth email verification did not issue a redirect");
        const target = new URL(result.headers.get("location"));
        assert.equal(target.origin + target.pathname, redirect, "Unexpected callback address");
        const code = target.searchParams.get("code");
        assert(code, "Confirmation redirect did not contain a PKCE code");
        return { code };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error("No matching Auth email arrived in the local Mailpit");
}

const a = client();
const b = client();
const address = `nuethub-auth-${crypto.randomUUID()}@example.com`;
const password = crypto.randomUUID() + "Aa!";
const denied = await b.rpc("get_me");
assert(denied.error, "Anonymous get_me unexpectedly succeeded");

const signup = await a.auth.signUp({ email: address, password, options: { emailRedirectTo: redirect } });
assert.equal(signup.error?.code, undefined, "Local signup failed");
assert.equal(signup.data.session, null, "Unverified address obtained a session");
const unverified = await b.auth.signInWithPassword({ email: address, password });
assert.equal(unverified.error?.code, "email_not_confirmed");

const confirmLink = await emailCode(address, "signup");
if (confirmLink.token) {
  const verified = await b.auth.verifyOtp({ type: "signup", token_hash: confirmLink.token });
  assert.equal(verified.error, null, "Explicit email confirmation failed");
  await b.auth.signOut({ scope: "local" });
}
const confirmation = confirmLink.token ? await a.auth.signInWithPassword({ email: address, password })
  : await a.auth.exchangeCodeForSession(confirmLink.code);
assert.equal(confirmation.error?.code, undefined, "Sign-in after confirmation failed");
const user = confirmation.data.user;
assert(user?.email_confirmed_at, "Auth user has no verified email timestamp");
const bootstrap = await a.rpc("account_bootstrap", { request_id: crypto.randomUUID() });
assert.equal(bootstrap.error, null, "Authenticated RPC transport failed");
assert.equal(bootstrap.data?.ok, true);
assert.equal(bootstrap.data?.data.id, user.id);
assert.deepEqual(bootstrap.data?.data.roles, ["student"]);
const staleToken = confirmation.data.session.access_token;
const claims = JSON.parse(Buffer.from(staleToken.split(".")[1], "base64url").toString("utf8"));
assert.equal(claims.sub, user.id);
assert.match(claims.session_id, /^[0-9a-f-]{36}$/);
const docker = promisify(execFile);
const { stdout: port } = await docker("docker", ["--context", "desktop-linux", "port", database, "5432/tcp"]);
assert.match(port, isolate ? /:55822\b/ : /:55422\b/, "Quota test needs the local NUEThub database");
const localSql = (query) => docker("docker", ["--context", "desktop-linux", "exec", database,
  "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atqc", query]);
const preamble = `set role nuet_rpc_owner; set "request.jwt.claims" = '${JSON.stringify({
  sub: user.id, session_id: claims.session_id, role: "authenticated",
})}';`;
function reserve(count) {
  const query = preamble + `select nuet_private.reserve_quota('bank', array(select gen_random_uuid() from generate_series(1,${count})), null);`;
  return docker("docker", ["--context", "desktop-linux", "exec", database,
    "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atqc", query]);
}
assert.equal((await reserve(9)).stdout.trim(), "9");
const requests = await Promise.allSettled(Array.from({ length: 12 }, () => reserve(1)));
assert.equal(requests.filter((request) => request.status === "fulfilled" && request.value.stdout.trim() === "10").length, 1);
assert.equal(requests.filter((request) => request.status === "rejected" && /QUOTA_EXCEEDED/.test(request.reason.stderr)).length, 11);

const revision = bootstrap.data.data.profile.revision;
const writes = await Promise.all(["Concurrent A", "Concurrent B"].map((display_name) => a.rpc("update_profile", {
  patch: { display_name }, expected_revision: revision, request_id: crypto.randomUUID(),
})));
assert.equal(writes.filter(({ data }) => data?.ok).length, 1);
assert.equal(writes.filter(({ data }) => data?.error?.code === "REVISION_CONFLICT").length, 1);

const testBillingKey = process.env.NUETHUB_TEST_BILLING_SIGNING_KEY;
if (testBillingKey) {
  const offer = crypto.randomUUID();
  const mode = await localSql("select coalesce((select value::text from nuet_private.platform_settings where setting_key = 'test_billing_enabled' and version=1), 'false');");
  assert.equal(mode.stdout.trim(), "false", "Use the billing suite with an isolated test configuration");
  await localSql(`
    insert into nuet_private.billing_offers(id, code, plan_code, version, provider, provider_price_ref, currency, amount_minor, billing_interval, enabled)
    values('${offer}', '${offer}', 'premium', 1, 'test', 'fixture', 'XTS', 100, 'month', true);
    insert into nuet_private.platform_settings(setting_key, version, value, status)
    values('test_billing_enabled', 1, 'true', 'active')
    on conflict(setting_key,version) do update set value='true';
  `);
  try {
    const publicOffers = await b.rpc("public_offers");
    assert.deepEqual(publicOffers.data?.data, [], "A TEST offer appeared in the public catalog");
    const checkoutRequest = crypto.randomUUID();
    const body = { offer_id: offer, expected_offer_version: 1, request_id: checkoutRequest };
    const checkout = await a.functions.invoke("billing-checkout", { body });
    assert.equal(checkout.error, null, "TEST checkout did not complete");
    assert.equal(checkout.data?.data?.state, "pending");
    assert.equal((await a.rpc("get_access")).data?.data.plan, "free", "Pending checkout granted premium");
    const duplicateCheckout = await a.functions.invoke("billing-checkout", { body });
    assert.equal(duplicateCheckout.data?.data?.checkoutId, checkout.data?.data?.checkoutId);

    const checkoutId = checkout.data?.data?.checkoutId;
    assert.match(checkoutId, /^[0-9a-f-]{36}$/);
    const { stdout: ref } = await localSql(`select provider_session_ref from nuet_private.checkout_attempts where id = '${checkoutId}';`);
    const event = {
      event_id: crypto.randomUUID(),
      session_ref: ref.trim(),
      offer_id: offer,
      customer_ref: "test-" + user.id,
      currency: "XTS",
      amount_minor: 100,
      revision: 2,
      event_type: "paid",
      occurred_at: new Date().toISOString(),
      paid_from: new Date(Date.now() - 1000).toISOString(),
      paid_through: new Date(Date.now() + 86_400_000).toISOString(),
    };
    async function send(candidate, signed = true) {
      const timestamp = String(Math.trunc(Date.now() / 1000));
      const input = JSON.stringify(candidate);
      const signature = signed ? createHmac("sha256", testBillingKey).update(timestamp + "." + input).digest("hex") : "0".repeat(64);
      const result = await fetch(api + "/functions/v1/billing-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-nuet-test-timestamp": timestamp, "x-nuet-test-signature": signature },
        body: input,
      });
      return { status: result.status, body: await result.json() };
    }
    assert.equal((await send(event, false)).status, 403);
    assert.equal((await send({ ...event, event_id: crypto.randomUUID(), amount_minor: 200 })).status, 422);
    const delivered = await Promise.all([send(event), send(event)]);
    assert(delivered.every(({ status, body }) => status === 200 && body.data?.state === "applied"), "Signed duplicate events failed");
    assert.equal(delivered.filter(({ body }) => body.data?.duplicate).length, 1);
    assert.equal((await send({ ...event, amount_minor: 200 })).status, 409);
    assert.equal((await send({ ...event, event_id: crypto.randomUUID(), event_type: "failed", revision: 1 })).body.data?.state, "ignored");
    assert.equal((await a.rpc("get_access")).data?.data.plan, "premium");
    const refund = await send({ ...event, event_id: crypto.randomUUID(), event_type: "refund", revision: 3 });
    assert.equal(refund.body.data?.state, "applied");
    assert.equal((await a.rpc("get_access")).data?.data.plan, "free");
    console.log("Local TEST billing PASS: pending, signature, amount, duplicate, event ordering, grant and refund.");
  } finally {
    await localSql(`update nuet_private.platform_settings set value='false' where setting_key='test_billing_enabled';
      update nuet_private.billing_offers set enabled=false where id='${offer}';`);
  }
}

if (process.env.NUETHUB_TEST_LOCAL_MFA === "1") {
  const input = {
    target: user.id, valid_until: new Date(Date.now() + 60_000).toISOString(),
    reason: "Synthetic local TOTP fixture", request_id: crypto.randomUUID(),
  };
  assert.match(user.id, /^[0-9a-f-]{36}$/);
  assert.equal((await a.rpc("admin_grant_access", input)).data?.error?.code, "PERMISSION_DENIED");
  await localSql(`insert into nuet_private.user_roles(account_id, role) values('${user.id}','owner');`);
  try {
    assert.equal((await a.rpc("admin_grant_access", input)).data?.error?.code, "MFA_REQUIRED");
    const factor = await a.auth.mfa.enroll({ factorType: "totp" });
    assert.equal(factor.error, null, "Could not enroll local TOTP");
    const base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const digits = factor.data.totp.secret.replace(/=+$/, "").toUpperCase();
    let bits = "";
    for (const digit of digits) {
      const value = base32.indexOf(digit);
      assert(value >= 0);
      bits += value.toString(2).padStart(5, "0");
    }
    const seed = Buffer.from((bits.match(/.{8}/g) ?? []).map((part) => Number.parseInt(part, 2)));
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.trunc(Date.now() / 30_000)));
    const digest = createHmac("sha1", seed).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    const code = String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
    const elevation = await a.auth.mfa.challengeAndVerify({ factorId: factor.data.id, code });
    assert.equal(elevation.error, null, "Local Auth rejected the TOTP challenge");
    const grant = await a.rpc("admin_grant_access", input);
    assert.equal(grant.data?.ok, true, "The database did not accept genuine Auth MFA proof");
    const revoke = await a.rpc("admin_revoke_grant", {
      grant_id: grant.data.data.grantId, reason: "End local fixture", request_id: crypto.randomUUID(),
    });
    assert.equal(revoke.data?.ok, true, "The synthetic grant could not be revoked");
    assert.equal((await a.auth.mfa.unenroll({ factorId: factor.data.id })).error, null,
      "Could not remove the synthetic factor before the standard password recovery test");
    console.log("Local MFA PASS: real Auth TOTP, AAL1 denied, recent AAL2 grant and revoke.");
  } finally {
    await localSql(`delete from nuet_private.user_roles where account_id='${user.id}' and role='owner';`);
  }
}

assert.equal((await a.auth.signOut({ scope: "local" })).error, null);
const stale = await fetch(`${api}/rest/v1/rpc/get_me`, {
  method: "POST",
  headers: {
    apikey: key, Authorization: `Bearer ${staleToken}`,
    "Content-Type": "application/json", "Content-Profile": "nuet_api",
  },
  body: "{}",
});
assert.equal((await stale.json()).error?.code, "UNAUTHENTICATED", "Logged-out token reached protected data");

const recovery = await a.auth.resetPasswordForEmail(address, { redirectTo: redirect + "?flow=recovery" });
assert.equal(recovery.error?.code, undefined, "Recovery request failed");
const { code: recoveryCode } = await emailCode(address, "recovery");
assert.equal((await a.auth.exchangeCodeForSession(recoveryCode)).error?.code, undefined, "Recovery PKCE exchange failed");
const replacement = crypto.randomUUID() + "Aa!";
assert.equal((await a.auth.updateUser({ password: replacement })).error?.code, undefined, "Password update failed");
assert.equal((await a.auth.signOut({ scope: "local" })).error, null);
assert.equal((await b.auth.signInWithPassword({ email: address, password })).error?.code, "invalid_credentials");
const login = await b.auth.signInWithPassword({ email: address, password: replacement });
assert.equal(login.data.user?.id, user.id, "Account UUID changed after recovery");
assert((await b.auth.exchangeCodeForSession(recoveryCode)).error, "A recovery code was reusable");
await b.auth.signOut({ scope: "local" });
console.log("Local Auth PASS: anonymous RPC denied, signup confirmation, PKCE, bootstrap, logout revocation and password recovery.");
console.log("Local concurrency PASS: one of two profile writes won and one of twelve quota claims took the final unit.");
