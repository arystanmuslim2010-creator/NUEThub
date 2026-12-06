import { ApiError } from "./apiError";
import { contentFields, uuid } from "./content";
import type { Json } from "./database";
import { readEditorialReview, type EditorialReview } from "./editorial";
import { rpc, type RpcArgs } from "./rpc";

type PaperKind = "full" | "math" | "thinking";
type SectionCode = "math" | "ctps";
const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
function id(value: Json) {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
}
function text(value: Json) {
  if (typeof value !== "string") throw invalid();
  return value;
}
function count(value: Json) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function rows<T>(value: Json, parse: (value: Json) => T): T[] {
  if (!Array.isArray(value)) throw invalid();
  return value.map(parse);
}
function paperKind(value: Json): PaperKind {
  if (value !== "full" && value !== "math" && value !== "thinking") throw invalid();
  return value;
}
function sectionCode(value: Json): SectionCode {
  if (value !== "math" && value !== "ctps") throw invalid();
  return value;
}

export async function listEditorialMocks(after?: string, signal?: AbortSignal, filters?: import("./editorial").CatalogFilters) {
  const data = contentFields(await rpc("admin_media_catalog", { collection: "mock", after_id: after, ...filters }, signal));
  return { total: count(data.total), items: rows(data.items,(value) => {
    const record = contentFields(value);
    const metadata = contentFields(record.metadata);
    return { id: id(record.id),kind: paperKind(metadata.kind),status: text(record.status),title: text(record.title),
      access: text(record.access_tier),revision: count(record.change_revision), version: count(record.version_no),
      draft: typeof record.draft_version_id === "string", preview: metadata.preview === true,
      questions: count(metadata.questions), sections: count(metadata.sections), seconds: count(metadata.seconds) };
  }),next: data.next_cursor === null ? null : id(data.next_cursor) };
}
export async function getEditorialMock(paperId: string,signal?: AbortSignal) {
  const data = contentFields(await rpc("admin_mock_preview",{ paper_id: paperId },signal));
  const paper = contentFields(data.paper);
  const version = contentFields(data.version);
  return { id: id(paper.id),kind: paperKind(paper.kind),revision: count(paper.change_revision),status: text(paper.status),
    draft: paper.draft_version_id !== null, title: text(version.title),description: text(version.description),
    level: text(version.difficulty),access: text(version.access_tier),preview: version.preview_enabled === true,format: id(version.format_id),
    sections: rows(data.sections,(value) => {
      const section = contentFields(value);
      return { id: id(section.id),code: sectionCode(section.code),title: text(section.title),
        duration: count(section.duration_seconds),count: count(section.expected_count),
        items: rows(section.items,(value) => {
          const item = contentFields(value);
          return { id: id(item.question_id),revisionId: id(item.revision_id) };
        }) };
    }) };
}
export type EditorialMock = Awaited<ReturnType<typeof getEditorialMock>>;
export type MockDraft = Omit<RpcArgs<"admin_save_mock">,"expected_revision" | "request_id" | "paper_id">;
export async function saveEditorialMock(draft: MockDraft,request: string,paper?: EditorialMock) {
  const output = contentFields(await rpc("admin_save_mock",{ ...draft,paper_id: paper?.id,
    expected_revision: paper?.revision ?? 0,request_id: request }));
  return id(output.id);
}
export async function reviewEditorialMock(paper: EditorialMock,reason: string,operation: "publish" | "archive") {
  return readEditorialReview(await rpc("admin_review_mock",{ paper_id: paper.id,expected_revision: paper.revision,reason,operation }));
}
export async function applyMockReview(paper: EditorialMock,review: EditorialReview,operation: "publish" | "archive",request: string) {
  await rpc(operation === "archive" ? "admin_archive_mock" : "admin_publish_mock",{
    review_id: review.id,manifest_hash: review.hash,expected_revision: paper.revision,request_id: request,
  });
}

export async function previewMockImport(paper: EditorialMock,sections: Json,request: string) {
  const result = contentFields(await rpc("admin_stage_mock_import",{ paper_id: paper.id,expected_revision: paper.revision,
    definition: { title: paper.title,description: paper.description,difficulty: paper.level,access_tier: paper.access,
      format_id: paper.format,preview_enabled: paper.preview,sections },request_id: request }));
  return { id: id(result.id),hash: text(result.hash),valid: result.valid === true,
    sections: rows(result.sections,(value) => {
      const entry = contentFields(value);
      return { code: sectionCode(entry.code),findings: rows(entry.findings,text),expected: count(entry.expected_count),
        questions: rows(entry.rows,(value) => {
          const row = contentFields(value);
          return { index: count(row.row),errors: rows(row.errors,text),warnings: rows(row.warnings,text) };
        }) };
    }) };
}
export async function commitMockImport(review: Awaited<ReturnType<typeof previewMockImport>>,request: string) {
  return rpc("admin_commit_mock_import",{ batch_id: review.id,manifest_hash: review.hash,request_id: request });
}
