import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { browserQa, localQa, otp, rpcData, workspacePage } from "./local-qa.mjs";

const output = "coverage/m3";
const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55175";
const { sql, makeAccount } = await localQa();
const [staff, learner, premium] = await Promise.all([makeAccount("admin"), makeAccount(), makeAccount()]);
const request = () => ({ request_id: crypto.randomUUID() });
const call = async (account, name, args) => rpcData(await account.client.rpc(name, args));
const factor = await staff.client.auth.mfa.enroll({ factorType: "totp" });
assert.equal(factor.error, null);
assert.equal((await staff.client.auth.mfa.challengeAndVerify({
  factorId: factor.data.id, code: otp(factor.data.totp.secret),
})).error, null);
await sql("insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until) values ('" +
  premium.id + "','manual','local-path-fixture-" + premium.id + "','premium',now(),now()+interval '1 hour')");

const { subjects } = await call(staff, "admin_taxonomy_list");
const math = subjects.find((subject) => subject.code === "math").id;
const thinking = subjects.find((subject) => subject.code === "ct").id;
const tag = crypto.randomUUID().slice(0, 8);
const topic = await call(staff, "admin_save_taxonomy", { kind: "topic", expected_revision: 0,
  changes: { subject_id: math, code: "path-qa-" + tag, title: "Path QA " + tag }, ...request() });
const prior = (await call(staff, "admin_stage_list")).paths.find((path) => path.subject_id === math);
assert(!prior || prior.title === "Local Mathematics QA", "Expected a local QA-only Mathematics path");
const path = prior ?? await call(staff, "admin_save_path", { subject_id: math, title: "Local Mathematics QA",
  expected_revision: 0, ...request() });
const stageTitles = ["Starter " + tag, "Advanced " + tag];
const stages = [];

async function question(prompt, index, stage) {
  const text = (data) => [{ type: "text", data }];
  const correct = "Correct choice " + index;
  const key = crypto.randomUUID();
  const candidate = await call(staff, "admin_create_question", { owner_kind: stage ? "stage" : "bank", stage_id: stage,
    draft: { subject_id: math, topic_id: topic.id, difficulty: "easy", prompt_blocks: text(prompt),
      option_blocks: [{ id: key, blocks: text(correct) }, { id: crypto.randomUUID(), blocks: text("Incorrect choice " + index) }],
      correct_option_id: key, explanation_blocks: text("Checked explanation " + index),
      rights_confirmed: true, source: "Local hybrid QA", license: "Synthetic test",
      access_tier: !stage && index > 3 ? "premium" : "free" }, ...request() });
  const review = await call(staff, "admin_review_publish", { entity_kind: "question", entity_id: candidate.id,
    expected_revision: candidate.revision, reason: "Publish synthetic path fixture" });
  await call(staff, "admin_publish", { review_id: review.review_id, manifest_hash: review.manifest_hash,
    expected_revision: candidate.revision, ...request() });
  return candidate.id;
}

for (const [index, title] of stageTitles.entries()) {
  const amount = index === 0 ? 6000 : 10000;
  const config = { path_id: path.id, title, description: "Local QA", threshold_bp: amount,
    access_tier: index === 0 ? "free" : "premium" };
  const stage = await call(staff, "admin_save_stage", { ...config, question_ids: [], expected_revision: 0, ...request() });
  const item = await question("Fixed question " + index + " " + tag, index, stage.id);
  await call(staff, "admin_save_stage", { ...config, question_ids: [item], expected_revision: stage.revision,
    stage_id: stage.id, ...request() });
  stages.push(stage.id);
}
for (let index = 1; index <= 6; index++) await question("Adaptive candidate " + index + " " + tag, index);

const current = (await call(staff, "admin_stage_list", { path_id: path.id })).paths.find((row) => row.id === path.id);
const review = await call(staff, "admin_review_path", { path_id: path.id, ordered_stage_ids: stages,
  expected_revision: current.change_revision, reason: "Review synthetic path order" });
assert.deepEqual(review.manifest.findings, []);
await call(staff, "admin_publish_path", { review_id: review.review_id, manifest_hash: review.manifest_hash,
  expected_revision: current.change_revision, ...request() });
assert.deepEqual((await call(learner, "get_path", { subject_id: thinking })).stages, []);

await mkdir(output, { recursive: true });
const browser = await browserQa();
const evidence = { browser: browser.version(), viewports: [], fixedRace: false, adaptiveFree: false, adaptivePremium: false };
try {
  const desktop = await workspacePage(browser, app, learner, 1440, 1000);
  await desktop.go("Practice Path");
  await desktop.page.getByRole("heading", { name: stageTitles[0] }).waitFor();
  await desktop.page.getByText("Premium", { exact: true }).waitFor();
  await desktop.snapshot(output + "/1440-fixed.png");
  await desktop.button("Start stage").click();
  await desktop.page.getByText("Fixed question 0 " + tag, { exact: true }).waitFor();
  await desktop.page.getByRole("button", { name: /Incorrect choice 0/ }).click();
  await desktop.button("Check answer").click();
  await desktop.page.getByText("Checked explanation 0", { exact: true }).waitFor();
  await desktop.button("Finish practice").click();
  await desktop.page.getByText("60% is required to complete this milestone.").waitFor();
  await desktop.button("Return to Practice Path").click();
  await desktop.button("Start stage").click();
  await desktop.page.getByRole("button", { name: /Correct choice 0/ }).click();
  await desktop.button("Check answer").click();
  await desktop.page.getByText("Checked explanation 0", { exact: true }).waitFor();

  const open = await call(learner, "resume_practice");
  const finish = { session_id: open.sessionId, expected_revision: open.revision, accept_unanswered: false };
  const responses = await Promise.all([
    learner.client.rpc("finish_practice", { ...finish, ...request() }),
    learner.client.rpc("finish_practice", { ...finish, ...request() }),
  ]);
  assert.equal(responses.filter(({ data }) => data?.data?.score?.stagePassed === true).length, 1);
  assert.equal(responses.filter(({ data }) => data?.error?.code === "SESSION_CLOSED").length, 1);
  assert.equal(await sql("select count(*) from nuet_private.stage_progress where account_id='" + learner.id + "'"), "1");
  evidence.fixedRace = true;
  await desktop.context.close();
  evidence.viewports.push({ width: 1440, cases: ["fixed thresholds", "failed attempt", "retry", "premium gate"] });

  const mobile = await workspacePage(browser, app, learner, 390, 844);
  await mobile.go("Practice Path");
  await mobile.page.getByRole("button", { name: stageTitles[0] + " Completed" }).click();
  await mobile.button("Retry").waitFor();
  assert.equal(await mobile.page.getByText("Daily goal · 1 / 20 questions checked").count(), 1);
  const toggle = mobile.page.getByRole("switch", { name: "Adaptive Path" });
  await toggle.click();
  await mobile.page.getByText("Recommended for you").waitFor();
  await mobile.button("Start adaptive session").click();
  await mobile.button("Start with 3").click();
  await mobile.page.getByText(/Adaptive candidate \d+ /).waitFor();
  await mobile.page.waitForURL((url) => url.pathname === "/workspace/practice-path" && url.searchParams.has("session"));
  const practiceLink = mobile.page.url();
  await mobile.page.reload();
  await mobile.page.getByText(/Adaptive candidate \d+ /).waitFor();
  assert.equal(mobile.page.url(), practiceLink);
  evidence.adaptiveUrlRecovery = true;
  await mobile.snapshot(output + "/390-adaptive.png");
  const active = await call(learner, "resume_practice");
  assert.equal(active.mode, "adaptive");
  assert.equal(active.items.length, 3);
  assert.equal(new Set(active.items.map((item) => item.question.id)).size, 3);
  assert.equal(active.adaptiveReasons.length, 3);
  await mobile.button("Save & exit").click();
  await mobile.page.getByRole("switch", { name: "Adaptive Path", checked: true }).click();
  await mobile.page.getByRole("switch", { name: "Adaptive Path", checked: false }).waitFor();
  await mobile.button("Resume practice").click();
  await mobile.page.getByRole("heading", { name: "Adaptive practice", exact: true }).waitFor();
  const data = await call(learner, "get_access");
  assert.equal(data.features.find((entry) => entry.code === "bank").used, 3);
  assert.equal(data.features.find((entry) => entry.code === "adaptive_path").used, 1);
  assert.equal((await call(learner, "get_path", { subject_id: math })).stages[0].completed_at !== null, true);
  evidence.adaptiveFree = true;
  evidence.viewports.push({ width: 390, cases: ["fixed completion from a second device", "adaptive smaller pool", "toggle and resume"] });
  await mobile.context.close();

  const premiumRun = (await call(premium, "start_practice", { mode: "adaptive", subject_id: math,
    desired_count: 6, ...request() })).session;
  assert.equal(premiumRun.items.length, 6);
  assert(premiumRun.items.some((item) => item.question.prompt[0].data === "Adaptive candidate 6 " + tag));
  evidence.adaptivePremium = true;
  await writeFile(output + "/browser.json", JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence));
} finally {
  await browser.close();
}
