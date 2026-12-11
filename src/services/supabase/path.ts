import { readAccess } from "./account";
import { ApiError } from "./apiError";
import { contentFields, uuid } from "./content";
import type { Json } from "./database";
import { readEditorialReview, type EditorialReview } from "./editorial";
import { rpc } from "./rpc";

const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
const id = (value: Json) => {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
};
const text = (value: Json) => {
  if (typeof value !== "string") throw invalid();
  return value;
};
const number = (value: Json) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
};
const entries = (value: Json) => {
  if (!Array.isArray(value)) throw invalid();
  return value;
};

export async function getPracticePath(subjectId: string, signal?: AbortSignal) {
  const result = contentFields(await rpc("get_path", { subject_id: subjectId }, signal));
  const daily = contentFields(result.daily);
  const recommendation = contentFields(result.recommendation);
  return {
    adaptive: result.adaptive === true, revision: number(result.settings_revision),
    access: readAccess(result.access), daily: { goal: number(daily.goal), completed: number(daily.completed) },
    recommendation: recommendation.mode === "fixed" ? id(recommendation.stage_id) : null,
    stages: entries(result.stages).map((value) => {
      const row = contentFields(value);
      return {
        id: id(row.stage_id), title: text(row.title), description: text(row.description), threshold: number(row.threshold_bp),
        count: number(row.item_count), reason: row.lock_reason === null ? null : text(row.lock_reason),
        completed: typeof row.completed_at === "string",
        evidence: row.evidence_session_id === null ? null : id(row.evidence_session_id),
      };
    }),
  };
}

export async function saveAdaptivePreference(enabled: boolean, revision: number, requestId: string) {
  await rpc("set_adaptive", { enabled, expected_revision: revision, request_id: requestId });
}

export async function getEditorialPaths(pathId?: string, signal?: AbortSignal) {
  const result = contentFields(await rpc("admin_stage_list", { path_id: pathId }, signal));
  return {
    paths: entries(result.paths).map((value) => {
      const row = contentFields(value);
      return { id: id(row.id), status: text(row.status), title: text(row.title), subjectId: id(row.subject_id),
        revision: number(row.change_revision), published: entries(row.published_order).map(id) };
    }),
    stages: entries(result.stages).map((value) => {
      const row = contentFields(value);
      const version = contentFields(row.version);
      return {
        id: id(row.id), status: text(row.status), revision: number(row.change_revision),
        title: text(version.title), description: text(version.description), thresholdBp: number(version.threshold_bp),
        version: number(version.version_no), draft: typeof row.draft_version_id === "string",
        tier: version.access_tier === "free" ? "free" : "premium",
        questionIds: entries(row.question_ids).map(id),
      };
    }),
  };
}

export type EditorialStage = Awaited<ReturnType<typeof getEditorialPaths>>["stages"][number];
export type EditorialPath = Awaited<ReturnType<typeof getEditorialPaths>>["paths"][number];
export async function saveEditorialPath(subjectId: string, title: string, requestId: string, current?: EditorialPath) {
  const result = contentFields(await rpc("admin_save_path", { subject_id: subjectId, title,
    expected_revision: current?.revision ?? 0, path_id: current?.id, request_id: requestId }));
  return id(result.id);
}
export async function saveEditorialStage(pathId: string, draft: {
  title: string; description: string; thresholdBp: number; tier: string; questionIds: string[];
}, requestId: string, current?: EditorialStage) {
  const args = { path_id: pathId, title: draft.title, description: draft.description, threshold_bp: draft.thresholdBp,
    access_tier: draft.tier, question_ids: draft.questionIds, expected_revision: current?.revision ?? 0,
    stage_id: current?.id, request_id: requestId };
  const result = contentFields(await rpc("admin_save_stage", args));
  return id(result.id);
}
export async function reviewEditorialPath(path: EditorialPath, order: string[], reason: string) {
  return readEditorialReview(await rpc("admin_review_path", { path_id: path.id, ordered_stage_ids: order,
    expected_revision: path.revision, reason }));
}
export async function publishEditorialPath(path: EditorialPath, review: EditorialReview, requestId: string) {
  await rpc("admin_publish_path", { review_id: review.id, manifest_hash: review.hash,
    expected_revision: path.revision, request_id: requestId });
}
