import assert from "node:assert/strict";
import { rpcData } from "./local-qa.mjs";

const request = () => ({ request_id: crypto.randomUUID() });
const blocks = (data) => [{ type: "text", data }];
const call = async (actor, name, args = {}) => rpcData(await actor.client.rpc(name, args));

function question(subject, topic, text, access = "free") {
  const correct = crypto.randomUUID();
  return {
    subject_id: subject, topic_id: topic ?? null, difficulty: "medium", access_tier: access,
    source: "NUEThub local visual QA", license: "Synthetic", rights_confirmed: true, correct_option_id: correct,
    prompt_blocks: blocks(text), explanation_blocks: blocks("Synthetic explanation for the visual review."),
    option_blocks: [{ id: correct, blocks: blocks("Correct choice") }, { id: crypto.randomUUID(), blocks: blocks("Other choice") }],
  };
}

export async function populateRecovery({ staff, learner, sql }) {
  assert.equal(process.env.NUETHUB_QA_ISOLATE, "final", "Expanded fixtures require the disposable Recovery stack");
  const taxonomy = await call(staff, "admin_taxonomy_list");
  const math = taxonomy.subjects.find((item) => item.code === "math");
  const thinking = taxonomy.subjects.find((item) => item.code === "ct");
  const format = taxonomy.formats.find((item) => item.code === "nuet" && item.version === 1);
  assert(math && thinking && format);
  const topics = await Promise.all([math, thinking].map(async (subject) => {
    const existing = taxonomy.topics.find((item) => item.subject_id === subject.id && item.status === "active");
    return existing ?? call(staff, "admin_save_taxonomy", { kind: "topic", expected_revision: 0, ...request(),
      changes: { subject_id: subject.id, title: subject === math ? "Algebra" : "Assumptions", code: "review-" + crypto.randomUUID() } });
  }));
  await sql("insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)" +
    " values ('" + learner.id + "','manual','recovery-" + learner.id + "','premium',now(),now()+interval '3 hours')");
  const created = [];
  for (let i = 0; i < 30; i += 5) {
    const items = await Promise.all(Array.from({ length: 5 }, async (_, offset) => {
      const index = i + offset;
      const subjectIndex = index % 4 === 0 ? 1 : 0;
      const draft = question([math, thinking][subjectIndex].id, topics[subjectIndex].id,
        "Practice evidence " + (index + 1) + ". Select the supported answer.");
      draft.option_blocks.push(...["Third choice", "Fourth choice", "Fifth choice"].map((text) => ({
        id: crypto.randomUUID(), blocks: blocks(text),
      })));
      const candidate = await call(staff, "admin_create_question", { owner_kind: "bank", draft, ...request() });
      await call(staff, "publish_content", {
        kind: "question", entity_id: candidate.id, expected_revision: candidate.revision, ...request(),
      });
      return { id: candidate.id, correct: draft.correct_option_id };
    }));
    created.push(...items);
  }
  const { session } = await call(learner, "start_practice", { mode: "bank", ordered_question_ids: created.map((item) => item.id), ...request() });
  for (const [index, item] of session.items.entries()) {
    const right = created.find(({ id }) => id === item.question.id).correct;
    const wrong = item.question.options.find(({ id }) => id !== right).id;
    const useRight = index % 5 < [3, 4, 3, 4, 4, 5][Math.floor(index / 5)];
    await call(learner, "check_practice_answer", {
      session_id: session.sessionId, item_id: item.itemId, question_revision_id: item.question.revisionId,
      selected_option_id: useRight ? right : wrong, expected_item_revision: item.itemRevision, ...request(),
    });
  }
  // Age only the named disposable account's real, server-graded attempts to exercise six dates.
  await sql("with ordered as (select id,row_number() over(order by ordinal)-1 as idx from nuet_private.question_attempts" +
    " where account_id='" + learner.id + "' and session_id='" + session.sessionId + "')" +
    " update nuet_private.question_attempts a set checked_at=now()-(25-5*(o.idx/5))*interval '1 day'," +
    " active_seconds=42+(o.idx%20)*3 from ordered o where a.id=o.id");
  const progress = await call(learner, "get_analytics", { period: 30 });
  assert.equal(progress.practice.firstCount, 30);
  assert.equal(progress.daily.filter((day) => day.first_count > 0).length, 6);

  const paths = await call(staff, "admin_stage_list");
  const path = paths.paths.find((item) => item.subject_id === math.id) ??
    await call(staff, "admin_save_path", { subject_id: math.id, title: "Mathematics route", expected_revision: 0, ...request() });
  const stages = [];
  for (const [index, title] of ["Number foundations", "Algebra & expressions", "Functions & graphs", "Geometry", "Mixed practice"].entries()) {
    const config = { path_id: path.id, title, description: "Review the topic and complete the stage.",
      threshold_bp: 7000 + 500 * Math.min(index, 2), access_tier: index < 2 ? "free" : "premium" };
    const stage = await call(staff, "admin_save_stage", { ...config, question_ids: [], expected_revision: 0, ...request() });
    const candidate = await call(staff, "admin_create_question", { owner_kind: "stage",
      stage_id: stage.id, draft: question(math.id, topics[0].id, title + ". Choose the supported answer."), ...request() });
    await call(staff, "publish_content", { kind: "question", entity_id: candidate.id, expected_revision: candidate.revision, ...request() });
    await call(staff, "admin_save_stage", { ...config, question_ids: [candidate.id], stage_id: stage.id, expected_revision: stage.revision, ...request() });
    stages.push(stage.id);
  }
  const retired = await call(staff, "admin_save_stage", { path_id: path.id, title: "Archived practice stage", description: "Retired fixture.",
    threshold_bp: 7000, access_tier: "free", question_ids: [], expected_revision: 0, ...request() });
  const retiredQuestion = await call(staff, "admin_create_question", { owner_kind: "stage", stage_id: retired.id,
    draft: question(math.id, topics[0].id, "Archived stage. Choose the supported answer."), ...request() });
  await call(staff, "publish_content", { kind: "question", entity_id: retiredQuestion.id, expected_revision: retiredQuestion.revision, ...request() });
  await call(staff, "admin_save_stage", { path_id: path.id, title: "Archived practice stage", description: "Retired fixture.",
    threshold_bp: 7000, access_tier: "free", question_ids: [retiredQuestion.id], stage_id: retired.id, expected_revision: retired.revision, ...request() });
  for (const ordered of [[...stages, retired.id], stages]) {
    const { paths } = await call(staff, "admin_stage_list", { path_id: path.id });
    const current = paths.find((item) => item.id === path.id);
    await call(staff, "publish_content", { kind: "path", entity_id: path.id, expected_revision: current.change_revision,
      stage_ids: ordered, reason: "Publish synthetic route for local visual evidence", ...request() });
  }

  const examKeys = new Set();
  async function mock(kind, title, freePreview) {
    const previous = (await call(staff, "admin_mock_list")).items.find((item) => item.title === title && item.status === "published");
    if (previous) {
      const keys = await sql("select k.correct_option_id from nuet_private.mock_papers p join nuet_private.mock_questions q" +
        " on q.mock_version_id=p.live_version_id join nuet_private.question_keys k on k.revision_id=q.question_revision_id" +
        " where p.id='" + previous.id + "'");
      keys.split(/\r?\n/).filter(Boolean).forEach((id) => examKeys.add(id));
      return previous;
    }
    const definition = { format_id: format.id, title, description: "Complete the timed sections in one attempt.",
      difficulty: "medium", access_tier: "premium", preview_enabled: freePreview };
    const identity = await call(staff, "admin_save_mock", { kind, ...definition, sections: {}, expected_revision: 0, ...request() });
    const sections = format.sections.filter(({ code }) => kind === "full" || code === (kind === "math" ? "math" : "ctps"));
    const batch = await call(staff, "admin_stage_mock_import", {
      paper_id: identity.id, expected_revision: identity.revision, ...request(),
      definition: { ...definition, sections: sections.map((section) => ({
        code: section.code, duration_seconds: section.duration_seconds,
        rows: Array.from({ length: section.required_count }, (_, index) => {
          const draft = question(section.code === "math" ? math.id : thinking.id, null,
            "Question " + (index + 1) + ". Choose the statement supported by the information.", "premium");
          examKeys.add(draft.correct_option_id);
          return { question_ref: section.code + "-" + (index + 1), draft };
        }),
      })) },
    });
    const draft = await call(staff, "admin_commit_mock_import", {
      batch_id: batch.id, manifest_hash: batch.hash, ...request(),
    });
    return call(staff, "publish_content", { kind: "mock", entity_id: identity.id, expected_revision: draft.revision, ...request() });
  }

  const full = await mock("full", "Full simulation 01.", true);
  await mock("math", "Mathematics · Section 01", false);
  await mock("thinking", "Thinking skills · Section 01", false);
  const archiveTitle = "Archived Mathematics · Section 02";
  let archivedMock = (await call(staff, "admin_catalog_archive", { collection: "mocks", search: archiveTitle }))
    .find((item) => item.title === archiveTitle && item.status === "archived");
  if (!archivedMock) {
    archivedMock = await mock("math", archiveTitle, false);
    const archive = await call(staff, "admin_review_mock", { paper_id: archivedMock.id, expected_revision: archivedMock.revision,
      operation: "archive", reason: "Synthetic review archive with retained history" });
    await call(staff, "admin_archive_mock", { review_id: archive.review_id, manifest_hash: archive.manifest_hash,
      expected_revision: archivedMock.revision, ...request() });
  }

  const { exam: first } = await call(learner, "start_mock", { paper_id: full.id, ...request() });
  let attempt = first;
  for (let sectionIndex = 0; sectionIndex < 2; sectionIndex++) {
    const section = attempt.section;
    for (const item of section.items.slice(0, sectionIndex === 0 ? 17 : 24)) {
      const answer = item.question.options.find(({ id }) => examKeys.has(id));
      assert(answer, "Expected synthetic exam choice");
      await call(learner, "save_exam_answer", {
        attempt_id: first.attemptId, section_id: section.id, item_id: item.itemId,
        option_id: answer.id, expected_item_revision: item.itemRevision, ...request(),
      });
    }
    attempt = await call(learner, "resume_mock", { attempt_id: first.attemptId });
    attempt = await call(learner, "submit_exam_section", { attempt_id: first.attemptId, section_id: section.id,
      expected_section_revision: attempt.section.revision, ...request() });
    if (sectionIndex === 0) attempt = await call(learner, "start_next_section", {
      attempt_id: first.attemptId, expected_revision: attempt.revision, ...request(),
    });
  }
  const result = await call(learner, "get_mock_result", { attempt_id: first.attemptId });
  assert.deepEqual([result.correct, result.total], [41, 60]);
  return { mock: full.id, result: first.attemptId, practice: session.sessionId, bank: created[0].id,
    archiveMock: archivedMock.id, archiveStage: retired.id };
}
