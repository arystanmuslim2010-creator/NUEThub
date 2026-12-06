import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";

const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55174";
assert.equal(new URL(app).hostname, "127.0.0.1");
const api = "http://127.0.0.1:55421";
const publicKey = process.env.NUETHUB_TEST_PUBLISHABLE_KEY;
const workerKey = process.env.NUETHUB_TEST_SECRET_KEY;
assert(publicKey?.startsWith("sb_publishable_") && workerKey, "Use test keys for the local NUEThub stack");
const docker = promisify(execFile);
const { stdout: port } = await docker("docker", ["--context","desktop-linux","port","supabase_db_nuethub-local","5432/tcp"]);
assert.match(port, /:55422\b/, "This test is restricted to the local NUEThub database");
async function sql(query) {
  const result = await docker("docker", ["--context","desktop-linux","exec","supabase_db_nuethub-local","psql",
    "-X","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-Atqc",query]);
  return result.stdout.trim();
}
const options = { db: { schema: "nuet_api" }, auth: { persistSession: false, autoRefreshToken: false } };
const worker = createClient(api, workerKey, options);
function data(result) {
  assert.equal(result.error, null, "RPC transport must succeed");
  assert.equal(result.data?.ok, true, result.data?.error?.code ?? "RPC must succeed");
  return result.data.data;
}
async function makeAccount(role) {
  const email = "nuethub-content-local-" + crypto.randomUUID() + "@example.com";
  const password = crypto.randomUUID() + "Aa!";
  const result = await worker.auth.admin.createUser({ email, password, email_confirm: true });
  assert(!result.error, "Could not create the synthetic account");
  const client = createClient(api, publicKey, options);
  assert(!(await client.auth.signInWithPassword({ email, password })).error);
  const account = data(await client.rpc("account_bootstrap", { request_id: crypto.randomUUID() }));
  if (role !== "student") await sql("insert into nuet_private.user_roles(account_id,role) values ('" + account.id + "','" + role + "')");
  return { id: account.id, email, password, client };
}
function otp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let buffer = 0;
  let bits = 0;
  const key = [];
  for (const character of secret.replace(/=+$/, "").toUpperCase()) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) { bits -= 8; key.push((buffer >>> bits) & 255); }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac("sha1", Buffer.from(key)).update(counter).digest();
  return ((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1e6).toString().padStart(6,"0");
}
const [admin, learner, premium] = await Promise.all([makeAccount("admin"), makeAccount("student"), makeAccount("student")]);
const factor = await admin.client.auth.mfa.enroll({ factorType: "totp" });
assert(!factor.error, "Local synthetic authenticator enrollment failed");
const mfa = await admin.client.auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: otp(factor.data.totp.secret) });
assert(!mfa.error, "Local synthetic authenticator is unavailable");
await sql("insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until) values ('" +
  premium.id + "','manual','local-content-fixture-" + premium.id + "','premium',now(),now()+interval '1 hour')");
const subjects = data(await admin.client.rpc("admin_taxonomy_list")).subjects;
const subject = subjects.find((candidate) => candidate.code === "math");
const topic = data(await admin.client.rpc("admin_save_taxonomy", { kind: "topic", expected_revision: 0, request_id: crypto.randomUUID(),
  changes: { subject_id: subject.id, title: "Local browser fixture", code: "fixture-" + crypto.randomUUID() } }));
const content = (value) => [{ type: "text", data: value }];
const knownKeys = Array.from({ length: 3 }, () => crypto.randomUUID());
const runTag = crypto.randomUUID().slice(0, 8);
const prompts = ["Browser free prompt", "Browser second free prompt", "Browser paid prompt"].map((prompt) => prompt + " " + runTag);
const rows = prompts.map((prompt, index) => ({
  question_ref: "browser-" + (index + 1),
  draft: { subject_id: subject.id, topic_id: topic.id, difficulty: "easy", prompt_blocks: content(prompt),
    option_blocks: [{ id: knownKeys[index], blocks: content("Synthetic correct choice") },
      { id: crypto.randomUUID(), blocks: content("Synthetic incorrect choice") }],
    explanation_blocks: content("Synthetic explanatory feedback."), correct_option_id: knownKeys[index],
    source: "Local integration fixture", license: "Synthetic test", rights_confirmed: true, access_tier: index === 2 ? "premium" : "free" },
}));

const localRequire = createRequire(import.meta.url);
const { chromium } = localRequire(process.env.NUETHUB_PLAYWRIGHT_MODULE ?? process.env.USERPROFILE + "/node_modules/playwright-core");
const browser = await chromium.launch({
  executablePath: process.env.NUETHUB_CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const output = "coverage/m2";
await mkdir(output, { recursive: true });
const savedEvidence = { target: api, browser: browser.version(), viewports: [], apiConcurrency: false };
const workspaces = [];
async function workspace(account, width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  workspaces.push(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const shell = page.locator(".workspace-shell");
  const nav = page.locator(width > 720 ? "#desktop-navigation" : "#drawer-navigation");
  async function login() {
    await page.goto(app + "/#workspace");
    const signIn = page.getByRole("heading", { name: "Sign in", exact: true });
    await Promise.race([signIn.waitFor(), shell.waitFor()]);
    if (await signIn.isVisible()) {
      await page.getByLabel("Email", { exact: true }).fill(account.email);
      await page.getByLabel("Password", { exact: true }).fill(account.password);
      await btn("Sign in").click();
      await shell.waitFor();
    }
  }
  async function openBank() {
    if (width <= 720) await btn("Menu").click();
    await nav.getByRole("link", { name: "Question Bank", exact: true }).click();
  }
  async function screenshot(name, suffix = "browser") {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Page overflow detected");
    assert.deepEqual(errors, [], "Page must run without JavaScript errors");
    await page.screenshot({ path: output + "/" + width + "-" + suffix + "-" + name + ".png" });
  }
  await login();
  return { context, page, nav, btn, openBank, screenshot };
}

try {
  const editor = await workspace(admin, 1440, 1000);
  await editor.btn("Admin").click();
  assert.equal(await editor.nav.locator("a").count(), 8);
  await editor.openBank();
  await editor.btn("Import CSV / JSON").click();
  await editor.page.getByLabel("CSV or JSON file").setInputFiles({
    name: "local-questions.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(rows)),
  });
  await editor.page.locator('select[name="provenance"]').selectOption("external");
  await editor.page.getByLabel("Source",{exact:true}).fill("External acceptance fixture");
  await editor.page.getByLabel("License",{exact:true}).fill("Written QA permission");
  await editor.btn("Preview import").click();
  await editor.page.getByText("Ready to create drafts.").waitFor();
  await editor.btn("Create 3 drafts").click();
  await editor.page.getByText("3 drafts imported.").waitFor();
  const questions = data(await admin.client.rpc("admin_question_list", { scope: "bank" })).items
    .filter((row) => row.topic_id === topic.id).sort((a, b) => a.bank_number - b.bank_number);
  assert.equal(questions.length, 3);
  await editor.page.getByRole("row").filter({ hasText: "#" + questions[0].bank_number })
    .getByRole("button", { name: "Publish",exact:true }).click();
  const unverifiedDialog = editor.page.getByRole("dialog",{name:"Publish question"});
  await unverifiedDialog.getByRole("button",{name:"Publish",exact:true}).click();
  await unverifiedDialog.getByText("Verify your admin session once to publish.", { exact: false }).waitFor();
  await unverifiedDialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await editor.nav.getByRole("link",{name:"Settings",exact:true}).click();
  await editor.btn("Security").click();
  await editor.btn("Set up or verify authenticator").click();
  await editor.page.getByLabel("Authenticator code").fill(otp(factor.data.totp.secret));
  await editor.btn("Verify").click();
  await editor.page.getByText("Authenticator verified for this session.").waitFor();
  await editor.openBank();
  for (const question of questions) {
    const draft = data(await admin.client.rpc("admin_get_draft",{question_id:question.id})).draft;
    assert.equal(draft.source,"External acceptance fixture");
    assert.equal(draft.license,"Written QA permission");
    await editor.page.getByRole("row").filter({ hasText: "#" + question.bank_number })
      .getByRole("button", { name: "Publish",exact:true }).click();
    const dialog=editor.page.getByRole("dialog",{name:"Publish question"});
    assert.equal(await dialog.getByLabel("Reason for sensitive changes").isVisible(),false);
    await dialog.getByRole("button",{name:"Publish",exact:true}).click();
    await editor.page.getByText("Question published.", { exact: true }).waitFor();
  }
  await editor.screenshot("bank", "staff");
  await editor.context.close();
  const mobileEditor = await workspace(admin, 390, 844);
  await mobileEditor.btn("Admin").click();
  await mobileEditor.openBank();
  await mobileEditor.btn("New question").click();
  await mobileEditor.page.getByRole("dialog", { name: "Create question" }).waitFor();
  await mobileEditor.page.locator('select[name="provenance"]').selectOption("original");
  await mobileEditor.page.getByText("NUEThub Original · Owned by NUEThub").waitFor();
  assert.equal(await mobileEditor.page.getByLabel("License",{exact:true}).count(),0);
  await mobileEditor.screenshot("new-question", "staff");
  await mobileEditor.btn("Cancel").click();
  await mobileEditor.context.close();

  const firstDevice = await workspace(learner, 1440, 1000);
  assert.equal(await firstDevice.nav.locator("a").count(), 7);
  assert.equal(await firstDevice.btn("Admin").count(), 0);
  await firstDevice.openBank();
  await firstDevice.page.getByRole("button", { name: "#" + questions[0].bank_number + " · Mathematics", exact: true }).waitFor();
  await firstDevice.screenshot("bank", "learner");
  await firstDevice.page.getByRole("button", { name: new RegExp("^#" + questions[2].bank_number + " · .*Premium$") }).click();
  await firstDevice.page.getByText("This question requires Premium.").waitFor();
  await firstDevice.btn("#" + questions[0].bank_number + " · Mathematics").click();
  await firstDevice.page.getByText(prompts[0], { exact: true }).waitFor();
  assert.equal(await firstDevice.page.getByText("Synthetic explanatory feedback.").count(), 0);
  await firstDevice.page.getByRole("button", { name: /Synthetic correct choice/ }).click();
  await firstDevice.page.waitForFunction(() => document.querySelector(".answer.selected") !== null);
  await firstDevice.page.waitForURL((url) => url.pathname === "/workspace/question-bank" && url.searchParams.has("session"));
  const practiceLink = firstDevice.page.url();
  await firstDevice.page.reload();
  await firstDevice.page.locator(".answer.selected").waitFor();
  assert.equal(firstDevice.page.url(), practiceLink);
  await firstDevice.page.goBack();
  await firstDevice.btn("Resume practice").waitFor();
  await firstDevice.page.goForward();
  await firstDevice.page.locator(".answer.selected").waitFor();
  await firstDevice.screenshot("pending-check", "learner");
  await firstDevice.context.close();

  const secondDevice = await workspace(learner, 390, 844);
  await secondDevice.openBank();
  await secondDevice.btn("Resume practice").click();
  await secondDevice.page.getByText(prompts[0], { exact: true }).waitFor();
  assert.match(await secondDevice.page.locator(".answer.selected").innerText(), /Synthetic correct choice/);
  await secondDevice.btn("Check answer").click();
  await secondDevice.page.getByText("Synthetic explanatory feedback.", { exact: true }).waitFor();
  await secondDevice.screenshot("checked", "learner");
  await secondDevice.btn("Finish practice").click();
  await secondDevice.page.getByRole("heading", { name: "Your results" }).waitFor();
  await secondDevice.screenshot("result", "learner");
  const prior = data(await learner.client.rpc("practice_history")).items[0];
  assert.equal(prior.correct, 1);
  assert.equal(prior.total, 1);
  const denied = await premium.client.rpc("resume_practice", { session_id: prior.id });
  assert.equal(denied.data.error.code, "NOT_FOUND");
  const outsider = await workspace(premium, 390, 844);
  await outsider.page.goto(practiceLink);
  await outsider.page.getByRole("alert").getByText("That record is unavailable.").waitFor();
  assert.equal(await outsider.page.getByText(prompts[0], { exact: true }).count(), 0);
  await outsider.context.close();
  savedEvidence.practiceUrlRecovery = true;

  const client = premium.client;
  const active = data(await client.rpc("start_practice", { mode: "bank", request_id: crypto.randomUUID(),
    ordered_question_ids: [questions[2].id] })).session;
  assert.equal(active.items[0].question.prompt[0].data, prompts[2]);
  const item = active.items[0];
  const first = { session_id: active.sessionId, item_id: item.itemId, expected_revision: item.itemRevision };
  const races = await Promise.all([0,1].map((index) => client.rpc("save_practice_draft", {
    ...first, selected_option_id: item.question.options[index].id, request_id: crypto.randomUUID(),
  })));
  assert.equal(races.filter((response) => response.data?.ok).length, 1);
  assert.equal(races.filter((response) => response.data?.error?.code === "REVISION_CONFLICT").length, 1);
  const successful = races.find((response) => response.data.ok).data.data;
  const checkedArgs = { session_id: active.sessionId, item_id: item.itemId, question_revision_id: item.question.revisionId,
    selected_option_id: successful.draftOptionId, expected_item_revision: successful.itemRevision, request_id: crypto.randomUUID() };
  const repeated = await Promise.all([client.rpc("check_practice_answer", checkedArgs), client.rpc("check_practice_answer", checkedArgs)]);
  assert.deepEqual(data(repeated[0]), data(repeated[1]));
  assert.equal(await sql("select count(*) from nuet_private.question_attempts where session_id = '" + active.sessionId + "'"), "1");
  savedEvidence.apiConcurrency = true;
  const selectionLearner = await makeAccount("student");
  await selectionLearner.client.rpc("set_bookmark", {
    question_id: questions[0].id, desired: true, request_id: crypto.randomUUID(),
  }).then(data);
  const selection = await workspace(selectionLearner, 390, 844);
  await selection.openBank();
  const firstNumber = selection.btn("#" + questions[0].bank_number + " · Mathematics");
  const secondNumber = selection.btn("#" + questions[1].bank_number + " · Mathematics");
  await selection.page.getByLabel("Topic", { exact: true }).selectOption(topic.id);
  await firstNumber.waitFor();
  const bookmarkFilter = selection.page.getByRole("checkbox", { name: "Bookmarked only" });
  await bookmarkFilter.check();
  await secondNumber.waitFor({ state: "hidden" });
  await bookmarkFilter.uncheck();
  await secondNumber.waitFor();
  await selection.btn("Select multiple").click();
  await secondNumber.click();
  await firstNumber.click();
  await selection.btn("Start selected").click();
  await selection.page.getByText(prompts[1], { exact: true }).waitFor();
  const selectedSession = data(await selectionLearner.client.rpc("resume_practice", {}));
  assert.deepEqual(selectedSession.items.map((item) => item.question.id), [questions[1].id, questions[0].id]);
  savedEvidence.numberIndexExactSelection = true;
  savedEvidence.viewports = [
    { width: 1440, cases: ["staff import, recent MFA publish, bank", "Free access, saved answer"] },
    { width: 390, cases: ["staff draft editor", "new browser context, persisted answer, checked feedback, raw result"] },
  ];
  await writeFile(output + "/browser.json", JSON.stringify(savedEvidence, null, 2) + "\n");
  console.log(JSON.stringify(savedEvidence));
} finally {
  await Promise.allSettled(workspaces.map((context) => context.close()));
  await browser.close();
}
