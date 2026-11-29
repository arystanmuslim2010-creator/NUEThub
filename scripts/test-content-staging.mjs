import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";

const ref = "zugrtquwhgtmksbcmnzd";
const api = "https://" + ref + ".supabase.co";
const key = process.env.NUETHUB_QA_STAGING_PUBLISHABLE_KEY;
const secret = process.env.NUETHUB_QA_STAGING_SECRET_KEY;
assert(process.env.NUETHUB_QA_STAGING_REF === ref && key?.startsWith("sb_publishable_") &&
  (secret?.startsWith("sb_secret_") || secret?.startsWith("eyJ")), "Verified staging credentials are required");
const configuration = { db: { schema: "nuet_api" }, auth: { persistSession: false, autoRefreshToken: false } };
const worker = createClient(api, secret, configuration);
const stagedActors = [];
const questions = [];
const runTag = crypto.randomUUID().slice(0, 12);
const exec = promisify(execFile);

function result(response) {
  assert.equal(response.error, null, "Staging RPC transport did not succeed");
  assert.equal(response.data?.ok, true, response.data?.error?.code ?? "Staging RPC returned no success");
  return response.data.data;
}
async function roleSql(statement) {
  try {
    await exec(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query",
      "--remote=" + ref, "--yes", statement], { windowsHide: true, timeout: 30_000 });
  } catch {
    throw new Error("Could not update the role of the staging QA account");
  }
}
async function account(role) {
  const email = "nuethub-m2-" + role + "-" + runTag + "@example.com";
  const password = crypto.randomUUID() + "Aa!";
  const created = await worker.auth.admin.createUser({ email, password, email_confirm: true });
  assert.equal(created.error?.code, undefined, "Could not create a synthetic staging account");
  const client = createClient(api, key, configuration);
  const login = await client.auth.signInWithPassword({ email, password });
  assert.equal(login.error?.code, undefined, "Could not sign into the isolated staging account");
  const profile = result(await client.rpc("account_bootstrap", { request_id: crypto.randomUUID() }));
  assert.match(profile.id, /^[0-9a-f-]{36}$/);
  if (role !== "student") {
    stagedActors.push(profile.id);
    await roleSql("insert into nuet_private.user_roles (account_id,role) values ('" + profile.id + "','" + role + "')");
  }
  return { client, email, password };
}

function code(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let value = 0, bits = 0;
  const key = [];
  for (const digit of secret.replace(/=+$/, "").toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(digit);
    bits += 5;
    if (bits >= 8) { bits -= 8; key.push((value >>> bits) & 255); }
  }
  const wait = Buffer.alloc(8);
  wait.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(key)).update(wait).digest();
  return ((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1e6).toString().padStart(6,"0");
}
async function freshAuth(client) {
  const enrolled = await client.auth.mfa.enroll({ factorType: "totp" });
  assert.equal(enrolled.error?.code, undefined, "Could not enroll the synthetic staging authenticator");
  const challenge = await client.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id, code: code(enrolled.data.totp.secret),
  });
  assert.equal(challenge.error?.code, undefined, "Staging rejected the synthetic authenticator");
}
const blocks = (data) => [{ type: "text", data }];
let publisher;
let evidence;
try {
  const editor = await account("editor");
  const admin = await account("admin");
  const learner = await account("student");
  publisher = admin.client;
  const taxonomy = result(await editor.client.rpc("admin_taxonomy_list"));
  const subject = taxonomy.subjects.find((row) => row.code === "math");
  const topic = result(await editor.client.rpc("admin_save_taxonomy", { kind: "topic", expected_revision: 0,
    request_id: crypto.randomUUID(), changes: { subject_id: subject.id, title: "Staging QA " + runTag, code: "qa-" + runTag } }));
  const correct = crypto.randomUUID();
  const question = {
    subject_id: subject.id, topic_id: topic.id, difficulty: "easy", access_tier: "free",
    prompt_blocks: blocks("Staging synthetic question " + runTag),
    explanation_blocks: blocks("Isolated synthetic staging feedback."),
    option_blocks: [
      { id: correct, blocks: blocks("First synthetic option") },
      { id: crypto.randomUUID(), blocks: blocks("Second synthetic option") },
    ],
    correct_option_id: correct, source: "Isolated QA", license: "Synthetic staging fixture", rights_confirmed: true,
  };
  const upload = result(await editor.client.rpc("admin_import_stage", { owner_kind: "bank",
    request_id: crypto.randomUUID(), rows_json: [{ question_ref: "qa-1", draft: question }] }));
  assert.equal(upload.valid, true);
  const commitArgs = { batch_id: upload.batch_id, manifest_hash: upload.manifest_hash, request_id: crypto.randomUUID() };
  const committed = result(await editor.client.rpc("admin_commit_import", commitArgs));
  assert.equal(committed.count, 1);
  assert.deepEqual(result(await editor.client.rpc("admin_commit_import", commitArgs)), committed);
  questions.push(...committed.items);
  const row = questions[0];
  const reviewArgs = { entity_kind: "question", entity_id: row.id, expected_revision: row.revision, reason: "Verify staging publication" };
  const editorReview = await editor.client.rpc("admin_review_publish", reviewArgs);
  assert.equal(editorReview.data.error.code, "PERMISSION_DENIED");
  const oldAuth = await publisher.rpc("admin_review_publish", reviewArgs);
  assert.equal(oldAuth.data.error.code, "SESSION_MFA_REQUIRED");
  await freshAuth(publisher);
  const review = result(await publisher.rpc("admin_review_publish", reviewArgs));
  const released = result(await publisher.rpc("admin_publish", { review_id: review.review_id, manifest_hash: review.manifest_hash,
    expected_revision: row.revision, request_id: crypto.randomUUID() }));
  assert.equal(released.status, "published");
  row.revision = released.revision;
  const meta = result(await learner.client.rpc("bank_page", { topic_ids: [topic.id] }));
  assert.equal(meta.total, 1);
  assert.equal(meta.items[0].bankNumber, row.bank_number);
  assert(!("prompt" in meta.items[0]) && !("correctOptionId" in meta.items[0]));
  const draftAccess = await learner.client.rpc("admin_get_draft", { question_id: row.id });
  assert.equal(draftAccess.data.error.code, "PERMISSION_DENIED");
  const start = result(await learner.client.rpc("start_practice", { mode: "bank", request_id: crypto.randomUUID(),
    ordered_question_ids: [row.id] })).session;
  const item = start.items[0];
  assert(!("checked" in item) && !("explanation" in item.question));
  assert.equal((await editor.client.rpc("resume_practice", { session_id: start.sessionId })).data.error.code,"NOT_FOUND");
  const grade = result(await learner.client.rpc("check_practice_answer", { session_id: start.sessionId,item_id: item.itemId,
    question_revision_id: item.question.revisionId, selected_option_id: correct, expected_item_revision: item.itemRevision,
    request_id: crypto.randomUUID() }));
  assert.equal(grade.checked.correct,true);
  const completion = result(await learner.client.rpc("finish_practice", { session_id: start.sessionId,
    expected_revision: start.revision, accept_unanswered: false, request_id: crypto.randomUUID() }));
  assert.equal(completion.score.correct,1);
  const nextDevice = createClient(api, key, configuration);
  assert.equal((await nextDevice.auth.signInWithPassword({ email: learner.email,password: learner.password })).error,null);
  assert.equal(result(await nextDevice.rpc("practice_history")).items[0].id,start.sessionId);
  const anonymous = await createClient(api,key,configuration).rpc("bank_page");
  assert(anonymous.error?.code,"Anonymous staging Bank request must fail");
  evidence = { project: ref, synthetic: true, importReplay: true, editorPublishDenied: true,
    recentMfa: true, bankMetadataOnly: true, crossUserAccessDenied: true, resultAcrossSessions: true,
    anonymousDenied: true, testQuestionsArchived: false, testRolesRevoked: false };
} finally {
  const failures = [];
  for (const row of questions) {
    if (!publisher) break;
    try {
      const review = result(await publisher.rpc("admin_review_publish", { entity_kind: "question", entity_id: row.id,
        expected_revision: row.revision, operation: "archive", reason: "Archive isolated test content" }));
      const archive = result(await publisher.rpc("admin_archive", { review_id: review.review_id, manifest_hash: review.manifest_hash,
        expected_revision: row.revision, request_id: crypto.randomUUID() }));
      assert.equal(archive.status,"archived");
    } catch { failures.push("archive"); }
  }
  if (evidence && !failures.length) evidence.testQuestionsArchived = true;
  for (const actor of stagedActors) {
    try { await roleSql("update nuet_private.user_roles set revoked_at = clock_timestamp() where account_id = '" +
      actor + "' and role in ('editor','admin') and revoked_at is null"); }
    catch { failures.push("role"); }
  }
  if (failures.length) throw new Error("Staging test cleanup requires review: " + failures.join(", "));
  if (evidence) evidence.testRolesRevoked = true;
}
await writeFile("coverage/m2/staging-content.json", JSON.stringify(evidence,null,2) + "\n");
console.log(JSON.stringify(evidence));
