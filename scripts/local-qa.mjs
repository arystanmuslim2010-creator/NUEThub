import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";

const stacks = {
  local: { database: "nuethub-local", port: 55421 },
  recovery: { database: "nuethub-recovery-rr", port: 55521 },
  final: { database: "nuethub-recovery-qa-final", port: 55621 },
  regression: { database: "nuethub-recovery-regression", port: 55721 },
  auth: { database: "nuethub-auth-qa", port: 55821 },
};
const stack = stacks[process.env.NUETHUB_QA_ISOLATE ?? "local"];
assert(stack, "Choose a supported loopback QA stack");
const dbContainer = "supabase_db_" + stack.database;
export const localApi = "http://127.0.0.1:" + stack.port;
const exec = promisify(execFile);
const options = { db: { schema: "nuet_api" }, auth: { persistSession: false, autoRefreshToken: false } };

export function rpcData(response) {
  assert.equal(response.error, null, "RPC transport failed");
  assert.equal(response.data?.ok, true, response.data?.error?.code ?? "RPC failed");
  return response.data.data;
}

export function otp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let buffer = 0;
  let bits = 0;
  const key = [];
  for (const digit of secret.replace(/=+$/, "").toUpperCase()) {
    buffer = (buffer << 5) | alphabet.indexOf(digit);
    bits += 5;
    if (bits >= 8) { bits -= 8; key.push((buffer >>> bits) & 255); }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(key)).update(counter).digest();
  return ((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1e6).toString().padStart(6,"0");
}

export async function localQa() {
  const publicKey = process.env.NUETHUB_TEST_PUBLISHABLE_KEY;
  const workerKey = process.env.NUETHUB_TEST_SECRET_KEY;
  assert(publicKey?.startsWith("sb_publishable_") && workerKey, "Use keys from the local NUEThub stack");
  const { stdout: port } = await exec("docker", ["--context", "desktop-linux", "port", dbContainer, "5432/tcp"]);
  assert(port.split(/\r?\n/).some((line) => line.endsWith(":" + (stack.port + 1))), "Use the isolated local database");
  const worker = createClient(localApi, workerKey, options);
  function sql(query) {
    return exec("docker", ["--context","desktop-linux","exec",dbContainer,"psql","-X","-U","postgres",
      "-d","postgres","-v","ON_ERROR_STOP=1","-Atqc",query]).then((signed) => signed.stdout.trim());
  }
  async function makeAccount(role = "student") {
    assert(["student","editor","admin","owner"].includes(role));
    const email = "nuethub-qa-" + crypto.randomUUID() + "@example.com";
    const password = crypto.randomUUID() + "Aa!";
    const created = await worker.auth.admin.createUser({ email,password,email_confirm:true });
    assert(!created.error, "Creating synthetic local account failed");
    const client = createClient(localApi, publicKey, options);
    assert(!(await client.auth.signInWithPassword({ email,password })).error, "Fixture account could not sign in");
    const account = rpcData(await client.rpc("account_bootstrap", { request_id: crypto.randomUUID() }));
    assert.match(account.id,/^[0-9a-f-]{36}$/);
    if (role !== "student") await sql("insert into nuet_private.user_roles(account_id,role) values ('" + account.id + "','" + role + "')");
    return { id: account.id,email,password,client };
  }
  return { sql,makeAccount };
}

export async function browserQa() {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.NUETHUB_PLAYWRIGHT_MODULE ?? process.env.USERPROFILE + "/node_modules/playwright-core");
  return chromium.launch({ executablePath: process.env.NUETHUB_CHROME_PATH ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
}

export async function workspacePage(browser, app, account, width, height, entry = "/#workspace") {
  assert.equal(new URL(app).hostname,"127.0.0.1", "Browser QA must use a local server");
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  const nav = page.locator(width > 720 ? "#desktop-navigation" : "#drawer-navigation");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(app + entry);
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await button("Sign in").click();
  await page.locator(".workspace-shell").waitFor();
  async function go(name) {
    if (width <= 720) await button("Menu").click();
    await nav.getByRole("link", { name, exact: true }).click();
  }
  async function snapshot(path, options = {}) {
    assert.deepEqual(faults, [], "Browser page errors");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Page exceeds viewport width");
    await page.screenshot({ ...options, path });
  }
  return { context, page, nav, go, button, snapshot };
}
