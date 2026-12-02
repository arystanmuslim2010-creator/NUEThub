import { execFile } from "node:child_process";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("delivers a minimal alert after a recoverable receiver failure", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "nuethub-alert-"));
  const health = join(fixture, "health.json");
  const probe = join(fixture, "probe.json");
  await writeFile(health, JSON.stringify({ rows: [{ health: {
    database: { connections: 11, connectionLimit: 20 }, webhook: { pendingOver15Min: 1 }, payment: {},
    privateFixture: "must never leave the source JSON",
  } }] }));
  await writeFile(probe, JSON.stringify({ probes: [{ label: "pages_root", ok: false }] }));

  const deliveries: unknown[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    deliveries.push(JSON.parse(body));
    response.writeHead(deliveries.length === 1 ? 503 : 204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a loopback test port");
    const { stdout } = await run(process.execPath, ["scripts/readiness-alert.mjs", health, probe], {
      env: { ...process.env, NUETHUB_ALERT_ENV: "local", NUETHUB_ALERT_ENDPOINT: `http://127.0.0.1:${address.port}` },
    });
    expect(JSON.parse(stdout).delivery).toBe("confirmed");
    expect(deliveries).toHaveLength(2);
    expect(deliveries[1]).toEqual({ environment: "local", sampledAt: expect.any(String),
      signals: ["HTTPS_OR_AUTH_UNAVAILABLE", "WEBHOOK_OVERDUE"] });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.all([unlink(health), unlink(probe)]);
    await rmdir(fixture);
  }
});
