import { ApiError, normalizeApiError, transportApiError } from "./apiError";
import { readData } from "./account";
import { supabase } from "./client";
import type { Json } from "./database";

export type SafeBlock =
  | { type: "text" | "math"; data: string }
  | { type: "image"; data: { assetId: string; alt: string } }
  | { type: "table"; data: string[][] };

export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const assetPath = /^\/storage\/v1\/object\/sign\/nuet-question-assets\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/;

export function contentFields(data: Json | undefined): Record<string, Json> {
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

function stringMatrix(data: Json): data is string[][] {
  return Array.isArray(data) && data.length > 0 && data.length <= 24 &&
    data.every((row) => Array.isArray(row) && row.length > 0 && row.length <= 10 &&
      Array.isArray(data[0]) && row.length === data[0].length &&
      row.every((cell) => typeof cell === "string" && cell.length <= 500));
}

export function readSafeBlocks(data: Json | undefined, allowEmpty = false): SafeBlock[] {
  if (!Array.isArray(data) || (!allowEmpty && data.length === 0) || data.length > 24) {
    throw new ApiError("TEMPORARY_UNAVAILABLE");
  }
  return data.map((value) => {
    const block = contentFields(value);
    if ((block.type === "text" || block.type === "math") && typeof block.data === "string" &&
      block.data.length > 0 && block.data.length <= 5000) {
      return { type: block.type, data: block.data };
    }
    if (block.type === "image") {
      const { assetId, alt } = contentFields(block.data);
      if (typeof assetId === "string" && uuid.test(assetId) && typeof alt === "string" && alt.length > 0 && alt.length <= 240) {
        return { type: "image", data: { assetId, alt } };
      }
    }
    if (block.type === "table" && stringMatrix(block.data)) return { type: "table", data: block.data };
    throw new ApiError("TEMPORARY_UNAVAILABLE");
  });
}

async function assetCall(body: FormData | Record<string, string | null>, signal?: AbortSignal) {
  if (!supabase) throw new ApiError("TEMPORARY_UNAVAILABLE");
  const { data, error } = await supabase.functions.invoke<Json>("question-assets", { body, signal });
  if (error) {
    const response = error.context;
    if (response instanceof Response) {
      const payload = await response.json().catch(() => null);
      const code = contentFields(contentFields(payload).error).code;
      if (typeof code === "string") throw normalizeApiError(code);
      throw transportApiError(response.status);
    }
    throw new ApiError("TEMPORARY_UNAVAILABLE");
  }
  return contentFields(readData(data));
}

export async function uploadQuestionAsset(file: File, requestId: string) {
  const form = new FormData();
  form.set("file", file);
  form.set("request_id", requestId);
  const asset = await assetCall(form);
  if (typeof asset.id !== "string" || !uuid.test(asset.id) ||
    typeof asset.width !== "number" || typeof asset.height !== "number") {
    throw new ApiError("TEMPORARY_UNAVAILABLE");
  }
  return { id: asset.id, width: asset.width, height: asset.height };
}

async function questionAssetUrl(input: Record<string, string | null>, signal?: AbortSignal) {
  const { path, expires_in } = await assetCall(input, signal);
  const origin = URL.parse(import.meta.env.VITE_SUPABASE_URL)?.origin;
  if (!origin || typeof path !== "string" || expires_in !== 60) throw new ApiError("TEMPORARY_UNAVAILABLE");
  const url = URL.parse(path, origin);
  if (url?.origin !== origin || !assetPath.test(url.pathname) || !url.searchParams.get("token")) {
    throw new ApiError("TEMPORARY_UNAVAILABLE");
  }
  return url.href;
}

export function staffQuestionAssetUrl(assetId: string, revisionId: string | null, signal?: AbortSignal) {
  return questionAssetUrl({ asset_id: assetId, revision_id: revisionId }, signal);
}

export function practiceQuestionAssetUrl(assetId: string, sessionId: string, itemId: string,
  purpose: "prompt" | "option" | "explanation", signal?: AbortSignal) {
  return questionAssetUrl({ scope: "practice", asset_id: assetId, session_id: sessionId, item_id: itemId, purpose }, signal);
}

export function examQuestionAssetUrl(assetId: string, attemptId: string, itemId: string,
  purpose: "prompt" | "option" | "explanation", signal?: AbortSignal) {
  return questionAssetUrl({ scope: "exam", asset_id: assetId, attempt_id: attemptId, item_id: itemId, purpose }, signal);
}
