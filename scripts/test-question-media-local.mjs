import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";

const api = "http://127.0.0.1:55421";
const publicKey = process.env.NUETHUB_TEST_PUBLISHABLE_KEY;
const workerKey = process.env.NUETHUB_TEST_SECRET_KEY;
assert(publicKey?.startsWith("sb_publishable_") && workerKey, "Local API keys are required");
const docker = promisify(execFile);
const { stdout: port } = await docker("docker", ["--context", "desktop-linux", "port", "supabase_db_nuethub-local", "5432/tcp"]);
assert.match(port, /:55422\b/, "Media test needs the local NUEThub database");
const localSql = (query) => docker("docker", ["--context", "desktop-linux", "exec", "supabase_db_nuethub-local",
  "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atqc", query]);

const options = { db: { schema: "nuet_api" }, auth: { autoRefreshToken: false, persistSession: false } };
const worker = createClient(api, workerKey, options);
async function verifiedAccount() {
  const client = createClient(api, publicKey, options);
  const email = "nuethub-media-" + crypto.randomUUID() + "@example.com";
  const password = crypto.randomUUID() + "Aa!";
  const created = await worker.auth.admin.createUser({ email, password, email_confirm: true });
  assert.equal(created.error?.code, undefined, "Could not create local test account");
  const login = await client.auth.signInWithPassword({ email, password });
  assert.equal(login.error?.code, undefined, "Could not sign in local test account");
  const bootstrap = await client.rpc("account_bootstrap", { request_id: crypto.randomUUID() });
  assert.equal(bootstrap.data?.ok, true);
  return { client, id: created.data.user.id, token: login.data.session.access_token };
}

function chunk(name, content) {
  const tag = Buffer.from(name);
  const frame = Buffer.alloc(12 + content.length);
  frame.writeUInt32BE(content.length, 0);
  tag.copy(frame, 4);
  content.copy(frame, 8);
  frame.writeUInt32BE(crc32(frame.subarray(4, -4)), frame.length - 4);
  return frame;
}

function png(pixel = 32, size = 1, rowFilter = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(1, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Author\0Strip this metadata")),
    chunk("IDAT", deflateSync(Buffer.from([rowFilter, pixel, pixel, pixel]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const [staff, student] = await Promise.all([verifiedAccount(), verifiedAccount()]);
await localSql("insert into nuet_private.user_roles(account_id, role) values ('" + staff.id + "','editor')");
const endpoint = api + "/functions/v1/question-assets";
function upload(token, file, requestId = crypto.randomUUID()) {
  const body = new FormData();
  body.set("request_id", requestId);
  body.set("file", file);
  return fetch(endpoint, { method: "POST", headers: { apikey: publicKey, Authorization: "Bearer " + token }, body });
}
function sign(token, assetId, revisionId = null) {
  return fetch(endpoint, { method: "POST", headers: {
    apikey: publicKey, Authorization: "Bearer " + token, "Content-Type": "application/json",
  }, body: JSON.stringify({ asset_id: assetId, revision_id: revisionId }) });
}

const image = new File([png()], "diagram.png", { type: "image/png" });
assert.equal((await upload(student.token, image)).status, 403);
assert.equal((await upload(staff.token, new File(["<svg/>"], "image.png", { type: "image/png" }))).status, 422);
assert.equal((await upload(staff.token, new File([png()], "image.jpg", { type: "image/jpeg" }))).status, 422);
assert.equal((await upload(staff.token, new File([png(32, 4097)], "huge.png", { type: "image/png" }))).status, 422);
assert.equal((await upload(staff.token, new File([png(32, 1, 255)], "bad-row.png", { type: "image/png" }))).status, 422);
assert.equal((await upload(staff.token, new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.png",
  { type: "image/png" }))).status, 422);
const requestId = crypto.randomUUID();
const parallel = await Promise.all([upload(staff.token, image, requestId), upload(staff.token, image, requestId)]);
for (const response of parallel) {
  assert.equal(response.status, 200, "Valid local PNG was not stored");
}
const [a, b] = await Promise.all(parallel.map((response) => response.json()));
assert.deepEqual(a, b, "Concurrent identical upload must return the same asset");
assert.equal(a.data.width, 1);
assert.equal(a.data.height, 1);
assert.equal((await upload(staff.token, new File([png(128)], "changed.png", { type: "image/png" }), requestId)).status, 409);
assert.equal((await sign(student.token, a.data.id)).status, 403);
assert.equal((await sign(staff.token, a.data.id, crypto.randomUUID())).status, 404);

const signed = await sign(staff.token, a.data.id);
assert.equal(signed.status, 200);
assert.equal(signed.headers.get("cache-control"), "private, no-store");
const { data: { path, expires_in: expiresIn } } = await signed.json();
assert.equal(expiresIn, 60);
const signedUrl = new URL(path, api);
assert.equal(signedUrl.origin, api);
const download = await fetch(signedUrl);
assert.equal(download.status, 200);
assert.match(download.headers.get("content-type"), /^image\/png/);
const stored = Buffer.from(await download.arrayBuffer());
assert.equal(stored.includes(Buffer.from("Strip this metadata")), false);
assert.equal(stored.includes(Buffer.from("tEXt")), false);
assert.equal(stored.subarray(16, 20).readInt32BE(), 1);
const publicUrl = new URL(signedUrl.pathname.replace("/object/sign/", "/object/public/"), api);
assert.equal((await fetch(publicUrl)).ok, false, "Private image was reachable in the public bucket route");
const direct = new URL(signedUrl.pathname.replace("/object/sign/", "/object/authenticated/"), api);
assert.equal((await fetch(direct, { headers: { apikey: publicKey, Authorization: "Bearer " + student.token } })).ok,
  false, "Student could bypass signed scope via the storage object path");
console.log(JSON.stringify({ target: "nuethub-local:55422", assertions: "PASS", authorizedRole: "editor",
  metadataStripped: true, concurrentReplay: true, expirySeconds: 60, directStorageDenied: true }));
