import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { browserQa, localQa, otp, rpcData, workspacePage } from "./local-qa.mjs";
import { stagingQa } from "./staging-qa.mjs";

const staging = process.argv[2] === "--staging";
const qa = staging ? await stagingQa() : await localQa();
const create = staging ? qa.account : qa.makeAccount;
const app = staging ? "http://127.0.0.1:55173" : "http://127.0.0.1:55174";
const out = "coverage/t13-students";
const browser = await browserQa();
const request = () => ({ request_id: crypto.randomUUID() });
const purpose = "Synthetic student support acceptance";
const proof = { app, staging, viewports: [1440, 390] };
let owner, student, grantId;

async function enroll(fixture) {
  const { data, error } = await fixture.client.auth.mfa.enroll({ factorType: "totp" });
  assert.equal(error, null);
  assert.equal((await fixture.client.auth.mfa.challengeAndVerify({ factorId: data.id, code: otp(data.totp.secret) })).error, null);
  return data.totp.secret;
}

async function authenticate(workspace, secret) {
  await workspace.nav.getByRole("button", { name: "Settings" }).click();
  await workspace.button("Set up or verify authenticator").click();
  await workspace.page.getByLabel("Authenticator code").fill(otp(secret));
  await workspace.button("Verify").click();
  await workspace.page.getByText("Authenticator verified for this session.").waitFor();
}

async function openStudents(workspace) {
  await workspace.nav.getByRole("button", { name: "Students" }).click();
  await workspace.page.getByLabel("Support reason").fill(purpose);
  await workspace.page.getByLabel("Search by name or email").fill(student.email.toUpperCase());
}

try {
  student = await create("student");
  if (staging) {
    const session = rpcData(await student.client.rpc("start_vocab", { mode: "mixed", minutes: 5, ...request() }));
    const card = { session_id: session.id, item_id: session.items[0].itemId };
    rpcData(await student.client.rpc("reveal_word", { ...card, ...request() }));
    rpcData(await student.client.rpc("rate_recall", { ...card, known: true, ...request() }));
  }
  const editor = await create("editor");
  const admin = await create("admin");
  owner = await create("owner");
  for (const fixture of [student, editor]) {
    const response = await fixture.client.rpc("admin_get_student", { target_account_id: student.id, purpose });
    assert.equal(response.error, null);
    assert.equal(response.data?.error?.code, "PERMISSION_DENIED");
  }
  const adminSecret = await enroll(admin);
  const ownerSecret = await enroll(owner);
  const ownerPage = await workspacePage(browser, app, owner, 1440, 900);
  await ownerPage.button("Admin ↗").click();
  await openStudents(ownerPage);
  await ownerPage.button("Find students").click();
  await ownerPage.page.getByText("Verify your admin session to open student support.").waitFor();
  await authenticate(ownerPage, ownerSecret);
  await openStudents(ownerPage);
  await ownerPage.page.getByLabel("Plan", { exact: true }).selectOption("free");
  await ownerPage.button("Find students").click();
  await ownerPage.page.getByText(student.email, { exact: true }).waitFor();
  await ownerPage.snapshot(out + (staging ? "/stage-1440-list.png" : "/local-1440-list.png"));
  await ownerPage.button("View profile").click();
  const profile = ownerPage.page.getByRole("dialog", { name: "Student profile" });
  await profile.getByText("Learning progress").waitFor();
  const before = rpcData(await owner.client.rpc("admin_get_student", { target_account_id: student.id, purpose })).progress;
  if (staging) assert.equal(before.words, 1);
  const expiry = new Date(Date.now() + 15 * 60_000);
  expiry.setMinutes(expiry.getMinutes() - expiry.getTimezoneOffset());
  await profile.getByLabel("Grant expires at").fill(expiry.toISOString().slice(0, 16));
  await profile.getByLabel("Reason", { exact: true }).fill(purpose);
  await ownerPage.button("Save Premium change").click();
  await profile.getByText("Manual Premium grant saved.").waitFor();
  await profile.getByText("Premium · active", { exact: true }).waitFor();
  const record = rpcData(await owner.client.rpc("admin_get_student", { target_account_id: student.id, purpose }));
  grantId = record.manualGrants[0].id;
  assert.equal(rpcData(await student.client.rpc("get_access")).plan, "premium");
  assert.deepEqual(record.progress, before);

  const adminPage = await workspacePage(browser, app, admin, 390, 900);
  await adminPage.button("Admin ↗").click();
  await authenticate(adminPage, adminSecret);
  await openStudents(adminPage);
  await adminPage.page.getByLabel("Plan", { exact: true }).selectOption("premium");
  await adminPage.button("Find students").click();
  await adminPage.button("View profile").click();
  const mobileProfile = adminPage.page.getByRole("dialog", { name: "Student profile" });
  await mobileProfile.getByText("Learning progress").waitFor();
  assert.equal(await mobileProfile.evaluate((dialog) => dialog.scrollTop), 0, "Profile opens at the top on mobile");
  assert.equal(await adminPage.button("Save Premium change").count(), 0);
  await adminPage.snapshot(out + (staging ? "/stage-390-profile.png" : "/local-390-profile.png"));
  const denied = await admin.client.rpc("admin_revoke_grant", { grant_id: grantId, reason: purpose, ...request() });
  assert.equal(denied.data?.error?.code, "PERMISSION_DENIED");
  await profile.getByLabel("Access action").selectOption(grantId);
  await profile.getByLabel("Reason", { exact: true }).fill(purpose);
  await ownerPage.button("Save Premium change").click();
  await profile.getByText("Manual Premium grant revoked.").waitFor();
  await profile.getByText("Free · active", { exact: true }).waitFor();
  assert.equal(rpcData(await student.client.rpc("get_access")).plan, "free");
  assert.deepEqual(rpcData(await owner.client.rpc("admin_get_student", { target_account_id: student.id, purpose })).progress, before);
  Object.assign(proof, { serverRolesChecked: true, search: true, filters: true, adminProfile: true,
    ownerGrantAndRevoke: true, progressPreserved: true });
} finally {
  try {
    if (grantId) rpcData(await owner.client.rpc("admin_revoke_grant", { grant_id: grantId, reason: purpose, ...request() }));
  } finally {
    await browser.close();
    if (staging) await qa.revokeRoles();
  }
}
await mkdir(out, { recursive: true });
await writeFile(out + (staging ? "/staging-browser.json" : "/local-browser.json"), JSON.stringify(proof, null, 2));
console.log(JSON.stringify(proof));
