import { contentFields, readSafeBlocks, uuid, type SafeBlock } from "./content";
import { ApiError } from "./apiError";
import type { Json } from "./database";
import { rpc, type RpcArgs } from "./rpc";

export interface EditorialDraft {
  subject_id: string;
  topic_id: string | null;
  difficulty: "easy" | "medium" | "hard";
  prompt_blocks: SafeBlock[];
  option_blocks: { id: string; blocks: SafeBlock[] }[];
  explanation_blocks: SafeBlock[];
  source: string;
  license: string;
  rights_confirmed: boolean;
  access_tier: "free" | "premium";
  correct_option_id: string;
}

const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
const id = (value: Json) => {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
};
const string = (value: Json) => {
  if (typeof value !== "string") throw invalid();
  return value;
};
const integer = (value: Json) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw invalid();
  return value;
};
const list = <T>(value: Json, read: (item: Json) => T) => {
  if (!Array.isArray(value)) throw invalid();
  return value.map(read);
};
const oneOf = <T extends string>(value: Json, choices: readonly T[]): T => {
  if (!choices.includes(value as T)) throw invalid();
  return value as T;
};
const archiveStatuses = ["draft", "published", "archived", "withdrawn"] as const;
const difficulties = ["easy", "medium", "hard"] as const;
const tiers = ["free", "premium"] as const;

export interface EditorialQuestion {
  id: string;
  number: number | null;
  revision: number;
  subjectId: string;
  topicId: string | null;
  draftRevisionId: string | null;
  liveRevisionId: string | null;
  status: typeof archiveStatuses[number];
  difficulty: EditorialDraft["difficulty"];
  tier: EditorialDraft["access_tier"];
  sectionCode: "math" | "ctps" | null;
  snippet?: string;
  version?: number;
}

export type QuestionScope = { owner_kind: "bank" }
  | { owner_kind: "stage"; stage_id: string }
  | { owner_kind: "mock"; mock_paper_id: string; mock_section_code: "math" | "ctps" };

export type BankCatalogFilters = Omit<RpcArgs<"admin_bank_catalog">, "archived" | "after_id">;
export type CatalogFilters = Omit<RpcArgs<"admin_media_catalog">, "collection" | "after_id">;

export async function getEditorialQuestions(scope: QuestionScope, archive: boolean, after?: string, signal?: AbortSignal, filters?: BankCatalogFilters) {
  const parent = scope.owner_kind === "stage" ? scope.stage_id : scope.owner_kind === "mock" ? scope.mock_paper_id : undefined;
  const result = contentFields(scope.owner_kind === "bank" ? await rpc("admin_bank_catalog", {
    archived: archive, after_id: after, ...filters,
  }, signal) : await rpc("admin_question_list", {
    scope: scope.owner_kind, parent_id: parent, archive_only: archive, after_id: after, page_size: 50,
  }, signal));
  return {
    total: typeof result.total === "number" ? integer(result.total) : null,
    items: list(result.items, (value): EditorialQuestion => {
      const row = contentFields(value);
      return { id: id(row.id), number: row.bank_number === null ? null : integer(row.bank_number),
        revision: integer(row.revision), subjectId: id(row.subject_id), topicId: row.topic_id === null ? null : id(row.topic_id),
        draftRevisionId: row.draft_revision_id === null ? null : id(row.draft_revision_id),
        liveRevisionId: row.live_revision_id === null ? null : id(row.live_revision_id),
        status: oneOf(row.status, archiveStatuses), difficulty: oneOf(row.difficulty, difficulties), tier: oneOf(row.access_tier, tiers),
        snippet: typeof row.snippet === "string" ? row.snippet : undefined,
        version: typeof row.version_no === "number" ? integer(row.version_no) : undefined,
        sectionCode: row.mock_section_code === null ? null : oneOf(row.mock_section_code, ["math", "ctps"] as const) };
    }),
    next: result.next_cursor === null ? null : id(result.next_cursor),
  };
}

export async function getEditorialTaxonomy(signal?: AbortSignal) {
  const result = contentFields(await rpc("admin_taxonomy_list", {}, signal));
  return {
    subjects: list(result.subjects, (value) => {
      const row = contentFields(value);
      return { id: id(row.id), title: string(row.title), active: row.active === true };
    }),
    topics: list(result.topics, (value) => {
      const row = contentFields(value);
      return { id: id(row.id), title: string(row.title), subjectId: id(row.subject_id),
        active: row.status === "active" };
    }),
    formats: list(result.formats, (value) => {
      const row = contentFields(value);
      return { id: id(row.id), title: string(row.title), status: string(row.status) };
    }),
  };
}

export async function getEditorialDraft(questionId: string, revisionId?: string, signal?: AbortSignal) {
  const result = contentFields(await rpc("admin_get_draft", { question_id: questionId, revision_id: revisionId }, signal));
  const raw = contentFields(result.draft);
  const draft: EditorialDraft = {
    subject_id: id(raw.subject_id), topic_id: raw.topic_id === null ? null : id(raw.topic_id),
    difficulty: oneOf(raw.difficulty, difficulties), access_tier: oneOf(raw.access_tier, tiers),
    prompt_blocks: readSafeBlocks(raw.prompt_blocks), option_blocks: list(raw.option_blocks, (value) => {
      const option = contentFields(value);
      return { id: id(option.id), blocks: readSafeBlocks(option.blocks) };
    }), explanation_blocks: readSafeBlocks(raw.explanation_blocks, true),
    rights_confirmed: raw.rights_confirmed === true,
    correct_option_id: id(raw.correct_option_id), source: string(raw.source), license: string(raw.license),
  };
  const question = contentFields(result.question);
  return { draft, revisionId: id(result.revision_id), revision: integer(question.change_revision), ownerKind: question.owner_kind };
}

export async function saveEditorialDraft(draft: EditorialDraft, requestId: string, scope: QuestionScope,
  existing?: { id: string; revision: number }) {
  const normalized: Json = { ...draft };
  const result = contentFields(existing
    ? await rpc("admin_save_question_draft", { question_id: existing.id, expected_revision: existing.revision,
      draft: normalized, request_id: requestId })
    : await rpc("admin_create_question", { ...scope, draft: normalized, request_id: requestId }));
  return { id: id(result.id), revisionId: id(result.revision_id), revision: integer(result.revision) };
}

export async function createEditorialTopic(subjectId: string, title: string, code: string, requestId: string) {
  await rpc("admin_save_taxonomy", { kind: "topic", changes: { subject_id: subjectId, title, code },
    expected_revision: 0, request_id: requestId });
}

type Change = "publish" | "archive" | "restore";
export interface EditorialReview {
  id: string | null;
  hash: string | null;
  manifest: Record<string, Json>;
  findings: string[];
}
export function readEditorialReview(value: Json): EditorialReview {
  const result = contentFields(value);
  const manifest = contentFields(result.manifest);
  return { id: result.review_id === null ? null : id(result.review_id),
    hash: result.manifest_hash === null ? null : string(result.manifest_hash),
    findings: manifest.findings === undefined ? [] : list(manifest.findings, string), manifest };
}
export async function reviewQuestionChange(questionId: string, revision: number, operation: Change,
  reason: string, semanticChange: boolean, source?: string) {
  return readEditorialReview(await rpc("admin_review_publish", { entity_kind: "question", entity_id: questionId,
    expected_revision: revision, reason, operation, semantic_change: semanticChange, source_revision_id: source }));
}
export async function applyQuestionChange(review: EditorialReview, revision: number, operation: Change, requestId: string) {
  const names = { publish: "admin_publish", archive: "admin_archive", restore: "admin_restore" } as const;
  await rpc(names[operation], { review_id: review.id, manifest_hash: review.hash, expected_revision: revision, request_id: requestId });
}

export interface ImportReview {
  id: string;
  hash: string;
  valid: boolean;
  rows: { index: number; ref: string | null; errors: string[]; warnings: string[] }[];
}
export async function previewEditorialImport(scope: QuestionScope, rows: Json[], requestId: string): Promise<ImportReview> {
  const result = contentFields(await rpc("admin_import_stage", { ...scope, rows_json: rows, request_id: requestId }));
  return { id: id(result.batch_id), hash: string(result.manifest_hash), valid: result.valid === true,
    rows: list(result.rows, (value) => {
      const row = contentFields(value);
      return { index: integer(row.row), ref: row.question_ref === null ? null : string(row.question_ref),
        errors: list(row.errors, string), warnings: list(row.warnings, string) };
    }) };
}
export async function commitEditorialImport(review: ImportReview, requestId: string) {
  const result = contentFields(await rpc("admin_commit_import", { batch_id: review.id, manifest_hash: review.hash, request_id: requestId }));
  return integer(result.count);
}

export async function getEditorialReports(signal?: AbortSignal) {
  const result = contentFields(await rpc("admin_reports", { status_filter: null, page_size: 50 }, signal));
  return list(result.items, (value) => {
    const row = contentFields(value);
    return { id: id(row.id), questionId: id(row.question_id), revisionId: id(row.revision_id),
      reason: string(row.reason_code), detail: string(row.detail), status: oneOf(row.status, ["open","investigating","resolved","rejected"]),
      revision: integer(row.revision) };
  });
}
export async function updateEditorialReport(reportId: string, revision: number, status: string, reason: string, requestId: string) {
  await rpc("admin_report_resolve", { report_id: reportId, expected_revision: revision, new_status: status, reason, request_id: requestId });
}

export async function reviewKeyCorrection(revisionId: string, newKey: string, reason: string) {
  return readEditorialReview(await rpc("admin_correction_preview", { revision_id: revisionId, corrected_key: newKey, reason }));
}
export async function applyKeyCorrection(review: EditorialReview, requestId: string) {
  await rpc("admin_apply_correction", { review_id: review.id, manifest_hash: review.hash, request_id: requestId });
}
