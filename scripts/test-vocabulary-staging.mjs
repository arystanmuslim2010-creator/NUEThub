import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { request, rpc, stagingQa, stagingRef, verifyMfa } from "./staging-qa.mjs";

const qa = await stagingQa();
const proof = { target: stagingRef };
const blocks = (data) => [{ type: "text", data }];
const key = crypto.randomUUID();
let admin, premium, published;
async function expectFailure(client, rpcName, input, error) {
  const response = await client.rpc(rpcName, input);
  assert.equal(response.error, null);
  assert.equal(response.data?.error?.code, error);
}
try {
  admin = await qa.account("admin");
  const free = await qa.account();
  premium = await qa.account();
  const word = await rpc(admin.client, "admin_save_word", {
    draft: { term: "Temporary UAT receipt " + crypto.randomUUID().slice(0, 8), definition: "A written record",
      translation: "Квитанция", examples: blocks("Keep the receipt."), level: "medium", access_tier: "premium",
      source: "Temporary staging UAT", license: "Synthetic", rights_confirmed: true,
      contexts: [{ prompt_blocks: blocks("Which word means written record?"),
        options: [{ id: key, blocks: blocks("Receipt") }, { id: crypto.randomUUID(), blocks: blocks("Letter") }],
        key, explanation: blocks("A receipt documents the transaction.") }],
    },
    expected_revision: 0, ...request(),
  });
  const publish = { kind: "word", entity_id: word.id, expected_revision: word.revision, ...request() };
  await expectFailure(free.client, "publish_content", publish, "PERMISSION_DENIED");
  await expectFailure(admin.client, "publish_content", publish, "SESSION_MFA_REQUIRED");
  await verifyMfa(admin.client);
  published = await rpc(admin.client, "publish_content", publish);
  assert.equal(published.status, "published");
  assert.deepEqual(await rpc(admin.client, "publish_content", publish), published);
  proof.publication = { roleEnforced: true, mfaEnforced: true, reasonOmitted: true, replay: true };

  const topic = (await rpc(admin.client, "bank_taxonomy", {})).topics.find((entry) => entry.code === "uat-math");
  assert(topic, "Run against the existing UAT catalogue");
  const question = { question_ref: "provenance-" + crypto.randomUUID(), draft: {
    subject_id: topic.subjectId, topic_id: topic.id, difficulty: "easy",
    prompt_blocks: blocks("External UAT provenance fixture " + crypto.randomUUID()),
    option_blocks: [{ id: key, blocks: blocks("First") }, { id: crypto.randomUUID(), blocks: blocks("Second") }],
    correct_option_id: key, explanation_blocks: blocks("First is correct."), access_tier: "free",
    source: "External fixture author", license: "Written test permission", rights_confirmed: false,
  } };
  const preview = (draft) => rpc(admin.client, "admin_import_stage", { owner_kind: "bank", rows_json: [draft], ...request() });
  const invalid = await preview(question);
  assert.equal(invalid.valid, false);
  assert(invalid.rows[0].errors.includes("RIGHTS_REQUIRED"));
  const valid = await preview({ ...question, draft: { ...question.draft, rights_confirmed: true } });
  assert.equal(valid.valid, true);
  proof.import = { externalMetadataAccepted: true, unconfirmedRightsRejected: true };

  await expectFailure(free.client, "start_vocab", { mode: "mixed", minutes: 10, ...request() }, "PLAN_REQUIRED");
  const start = await rpc(free.client, "start_vocab", { mode: "mixed", minutes: 5, ...request() });
  assert.equal(start.flow, "recall");
  assert(start.items.length > 1 && start.items.length <= 10 && start.items.every((item) => item.context === null));
  const freeItem = start.items[0];
  const card = { session_id: start.id, item_id: freeItem.itemId };
  await rpc(free.client, "reveal_word", { ...card, ...request() });
  const input = { ...card, known: true, ...request() };
  const receipt = await rpc(free.client, "rate_recall", input);
  assert.equal(receipt.progress.status, "known");
  const device = await qa.newDevice(free);
  assert.deepEqual(await rpc(device, "rate_recall", input), receipt);
  assert.equal((await rpc(device, "resume_vocab", { session_id: start.id })).position, 1);
  assert.equal((await rpc(device, "vocab_page", { search: freeItem.term })).items.find((item) => item.word_id === freeItem.wordId).learning_status, "known");
  await rpc(device, "finish_vocab", { session_id: start.id, ...request() });
  await expectFailure(device, "start_vocab", { mode: "mixed", minutes: 5, ...request() }, "QUOTA_EXCEEDED");
  proof.free = { advances: true, persistedOnNewLogin: true, quota: true };

  await qa.temporaryPremium(premium, true);
  assert.equal((await rpc(premium.client, "get_analytics", { period: 30 })).days, 30);
  let session = await rpc(premium.client, "start_vocab", { mode: "mixed", minutes: 10, ...request() });
  assert.equal(session.flow, "phased");
  const sessionId = session.id;
  const expected = ["known", "needs_review", "learned", "still_learning"];
  const checks = new Map();
  for (const [index, pinned] of session.items.entries()) {
    const draft = await rpc(admin.client, "admin_get_word_draft", { word_id: pinned.wordId });
    checks.set(pinned.itemId, draft.draft.contexts.map((context) => context.key));
    assert.equal(session.phase, "recall");
    assert.equal(session.position, index);
    assert.equal(session.items[index].context, null);
    const args = { session_id: sessionId, item_id: pinned.itemId };
    await rpc(premium.client, "reveal_word", { ...args, ...request() });
    await rpc(premium.client, "rate_recall", { ...args, known: index % 4 < 2, ...request() });
    session = await rpc(premium.client, "resume_vocab", { session_id: sessionId });
  }
  const signedInAgain = await qa.newDevice(premium);
  await qa.temporaryPremium(premium, false);
  session = await rpc(signedInAgain, "resume_vocab", { session_id: sessionId });
  assert.equal(session.phase, "test");
  assert.equal(session.position, 0);
  assert(session.items.length >= 4);
  let graded = 0;
  for (const index of [0, 1, 2, 3]) {
    const item = session.items[index];
    assert.equal(item.revealed, null);
    const keys = checks.get(item.itemId);
    const option = item.context.options.find((choice) => keys.includes(choice.id) === (index % 2 === 0));
    assert(option);
    const grade = await rpc(signedInAgain, "check_context", { session_id: sessionId, item_id: item.itemId,
      context_item_id: item.context.id, option_id: option.id, ...request() });
    assert.equal(grade.progress.status, expected[index]);
    assert.equal(grade.progress.mastered, false);
    if (index < 3) session = await rpc(signedInAgain, "advance_vocab", { session_id: sessionId, position: index + 1,
      expected_revision: session.revision, ...request() });
    graded++;
  }
  const ended = await rpc(signedInAgain, "finish_vocab", { session_id: sessionId, ...request() });
  assert.deepEqual(ended.result.outcomes.map((outcome) => outcome.status), expected);
  await expectFailure(signedInAgain, "start_vocab", { mode: "mixed", minutes: 10, ...request() }, "PLAN_REQUIRED");
  await expectFailure(signedInAgain, "get_analytics", { period: 30 }, "PLAN_REQUIRED");
  proof.premium = { phasesResumedOnNewLogin: true, graded, outcomes: expected, immediateMastery: false, leaseAfterDowngrade: true };
} finally {
  try {
    if (published) {
      const review = await rpc(admin.client, "admin_review_word", { word_id: published.id, expected_revision: published.revision,
        operation: "archive", reason: "Archive temporary staging smoke fixture" });
      await rpc(admin.client, "admin_apply_word_review", { review_id: review.review_id, manifest_hash: review.manifest_hash, ...request() });
      proof.temporaryWordArchived = true;
    }
  } finally {
    if (premium) await qa.temporaryPremium(premium, false);
    await qa.revokeRoles();
  }
}
await mkdir("coverage/uat-fixes", { recursive: true });
await writeFile("coverage/uat-fixes/staging-smoke.json", JSON.stringify(proof, null, 2) + "\n");
console.log(JSON.stringify(proof));
