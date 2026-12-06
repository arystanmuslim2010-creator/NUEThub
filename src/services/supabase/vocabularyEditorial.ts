import { csvRows } from "../questionImport";
import { contentFields as fields, readSafeBlocks } from "./content";
import type { Json } from "./database";
import { rpc } from "./rpc";

export const wordImportColumns = [
  "term", "definition", "translation", "examples", "topic_id", "level", "access_tier",
  "source", "license", "rights_confirmed", "contexts",
];

export async function parseWordImport(file: File): Promise<Json[]> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Upload a file up to 10 MB.");
  const text = (await file.text()).replace(/^\uFEFF/, "");
  let rows: Json[];
  if (/\.csv$/i.test(file.name)) {
    const [header, ...values] = csvRows(text, wordImportColumns.length);
    if (header?.length !== wordImportColumns.length || wordImportColumns.some((column) => !header.includes(column))) {
      throw new Error("Use the Vocabulary import CSV columns shown in the template.");
    }
    rows = values.map((row) => {
      if (row.length !== header.length) return null;
      const draft: Record<string, Json> = Object.fromEntries(header.map((column, index) => [column, row[index]]));
      draft.topic_id = draft.topic_id || null;
      for (const field of ["examples", "contexts", "rights_confirmed"]) {
        try { draft[field] = JSON.parse(String(draft[field])); }
        catch { draft[field] = null; }
      }
      return draft;
    });
  } else if (/\.json$/i.test(file.name)) {
    try { rows = JSON.parse(text); }
    catch { throw new Error("This file is not valid JSON."); }
  } else throw new Error("Use a CSV or JSON file.");
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error("Import 1–500 words at a time.");
  return rows;
}

export async function listEditorialWords(after_id?: string, signal?: AbortSignal, filters?: import("./editorial").CatalogFilters) {
  const result = fields(await rpc("admin_media_catalog", { collection: "word", after_id, ...filters }, signal));
  if (!Array.isArray(result.items)) throw new Error("The word library could not be loaded.");
  return { total: Number(result.total), next: result.next_cursor as string | null, items: result.items.map((value) => {
    const row = fields(value);
    const metadata = fields(row.metadata);
    return { id: String(row.id), term: String(row.title), access: String(row.access_tier), level: String(metadata.level),
      definition: String(metadata.definition), topic: typeof metadata.topic === "string" ? metadata.topic : null,
      status: String(row.status), revision: Number(row.change_revision), version: Number(row.version_no), draft: typeof row.draft_version_id === "string" };
  }) };
}

export async function getEditorialWord(word_id: string, signal?: AbortSignal) {
  const data = fields(await rpc("admin_get_word_draft", { word_id }, signal));
  return { id: String(data.id), revision: Number(data.revision), draft: fields(data.draft) };
}
export function previewWord(draft: Record<string, Json>) {
  return (Array.isArray(draft.contexts) ? draft.contexts : []).map((entry) => {
    const context = fields(entry);
    return { id: String(context.key), prompt: readSafeBlocks(context.prompt_blocks),
      explanation: readSafeBlocks(context.explanation), options: (context.options as Json[]).map((option) => {
        const row = fields(option);
        return { id: String(row.id), blocks: readSafeBlocks(row.blocks) };
      }) };
  });
}
export async function saveEditorialWord(draft: Json, expected_revision: number, request_id: string, word_id?: string) {
  return fields(await rpc("admin_save_word", { draft, expected_revision, word_id, request_id }));
}
export async function reviewEditorialWord(word_id: string, expected_revision: number, operation: "publish" | "archive", reason: string) {
  const review = fields(await rpc("admin_review_word", { word_id, expected_revision, operation, reason }));
  return { id: String(review.review_id), hash: String(review.manifest_hash), manifest: fields(review.manifest) };
}
export async function applyWordReview(review_id: string, manifest_hash: string, request_id: string) {
  return rpc("admin_apply_word_review", { review_id, manifest_hash, request_id });
}
export async function stageWordImport(rows_json: Json[], request_id: string) {
  const result = fields(await rpc("admin_stage_vocab_import", { rows_json, request_id }));
  const rows = Array.isArray(result.rows) ? result.rows : [];
  return { id: String(result.id), hash: String(result.hash), valid: result.valid === true, rows: rows.map((value) => {
    const row = fields(value);
    return { number: Number(row.row), errors: Array.isArray(row.errors) ? row.errors.map(String) : [] };
  }) };
}
export async function commitWordImport(batch_id: string, manifest_hash: string, request_id: string) {
  return rpc("admin_commit_vocab_import", { batch_id, manifest_hash, request_id });
}
