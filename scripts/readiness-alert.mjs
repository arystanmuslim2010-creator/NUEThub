import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";

const [healthPath, probePath] = process.argv.slice(2);
assert(healthPath && probePath, "Supply the health and HTTPS probe JSON files");
const health = JSON.parse(await readFile(healthPath, "utf8")).rows?.[0]?.health;
const probe = JSON.parse(await readFile(probePath, "utf8"));
assert(health?.database && health?.webhook && health?.payment && Array.isArray(probe.probes), "Invalid monitoring sample");

const signals = [];
if (probe.probes.some((p) => p.ok === false)) signals.push("HTTPS_OR_AUTH_UNAVAILABLE");
if (health.database.connections / health.database.connectionLimit > 0.8) signals.push("POSTGRES_CONNECTION_PRESSURE");
if (health.webhook.pendingOver15Min > 0) signals.push("WEBHOOK_OVERDUE");
if (health.webhook.quarantinedLastHour > 0 || health.webhook.payloadConflictsLastHour > 0) signals.push("WEBHOOK_REVIEW");
if (health.payment.mismatchedLast24h > 0) signals.push("PAYMENT_MISMATCH");

const environment = process.env.NUETHUB_ALERT_ENV ?? "local";
assert(["local", "staging", "production"].includes(environment), "Unsupported alert environment");
const event = { environment, signals, sampledAt: new Date().toISOString() };
if (signals.length === 0) {
  console.log(JSON.stringify({ ...event, delivery: "not_needed" }));
} else if (!process.env.NUETHUB_ALERT_ENDPOINT) {
  console.log(JSON.stringify({ ...event, delivery: "unconfigured" }));
  process.exitCode = 1;
} else {
  const target = new URL(process.env.NUETHUB_ALERT_ENDPOINT);
  const token = process.env.NUETHUB_ALERT_TOKEN;
  assert(target.protocol === "https:" || (environment === "local" && target.protocol === "http:" && target.hostname === "127.0.0.1"));
  assert(!target.username && !target.password && !target.hash && (token || environment === "local"));
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let delivered = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(target, { method: "POST", headers, body: JSON.stringify(event),
        signal: AbortSignal.timeout(5000), redirect: "error" });
      await response.body?.cancel();
      delivered = response.ok;
      if (delivered || (response.status < 500 && response.status !== 429)) break;
    } catch {
      // Network failures can be retried within the fixed delivery budget.
    }
    if (attempt < 2) await wait(250 * (attempt + 1));
  }
  console.log(JSON.stringify({ ...event, delivery: delivered ? "confirmed" : "failed" }));
  if (!delivered) process.exitCode = 1;
}
