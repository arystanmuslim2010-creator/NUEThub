import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const app = new URL(process.argv[2] ?? "https://nuethub.pages.dev");
const backend = new URL(process.argv[3] ?? "https://zugrtquwhgtmksbcmnzd.supabase.co");
const publishableKey = process.env.NUETHUB_PROBE_PUBLISHABLE_KEY;
for (const target of [app, backend]) {
  assert(target.protocol === "https:" || (target.protocol === "http:" && target.hostname === "127.0.0.1"));
  assert.equal(target.href, target.origin + "/", "Supply a bare origin");
}
assert(!publishableKey || publishableKey.startsWith("sb_publishable_"), "Use only a Supabase publishable key");

async function probe(label, url, headers, verify) {
  const started = performance.now();
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000), redirect: "error" });
    const body = await response.text();
    return { label, status: response.status, ok: response.ok && verify(response, body), ms: Math.round(performance.now() - started) };
  } catch {
    return { label, ok: false, ms: Math.round(performance.now() - started) };
  }
}

const appHtml = (response, body) => response.headers.get("content-type")?.includes("text/html") === true
  && body.includes('id="root"') && body.includes("/assets/");
const probes = await Promise.all([
  probe("pages_root", app, {}, appHtml),
  probe("pages_deep_link", new URL("/workspace/profile", app), {}, appHtml),
  probe("pages_auth_callback", new URL("/workspace/auth/callback", app), {}, appHtml),
  ...(publishableKey ? [probe("supabase_auth_health", new URL("/auth/v1/health", backend),
    { apikey: publishableKey }, (response) => response.headers.get("content-type")?.includes("application/json") === true)]
    : [{ label: "supabase_auth_health", skipped: "publishable_key_missing" }]),
]);
console.log(JSON.stringify({ sampledAt: new Date().toISOString(), probes }));
if (probes.some((result) => result.ok === false)) process.exitCode = 1;
