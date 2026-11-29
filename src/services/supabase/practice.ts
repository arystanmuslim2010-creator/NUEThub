import { readAccess, type AccessInfo } from "./account";
import { ApiError } from "./apiError";
import { contentFields, readSafeBlocks, uuid, type SafeBlock } from "./content";
import type { Json } from "./database";
import { rpc, type RpcArgs } from "./rpc";

type SubjectCode = "math" | "ct" | "ps";
type Difficulty = "easy" | "medium" | "hard";
type Progress = "unseen" | "first_correct" | "incorrect" | "corrected";

const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
function id(value: Json): string {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
}
function integer(value: Json): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function text(value: Json): string {
  if (typeof value !== "string") throw invalid();
  return value;
}
function flag(value: Json): boolean {
  if (typeof value !== "boolean") throw invalid();
  return value;
}
function list<T>(value: Json, read: (item: Json) => T): T[] {
  if (!Array.isArray(value)) throw invalid();
  return value.map(read);
}
function oneOf<T extends string>(value: Json, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) throw invalid();
  return value as T;
}
const subjectCodes = ["math", "ct", "ps"] as const;
const difficulties = ["easy", "medium", "hard"] as const;
const progressStates = ["unseen", "first_correct", "incorrect", "corrected"] as const;

export interface BankItem {
  id: string;
  bankNumber: number;
  subject: SubjectCode;
  subjectId: string;
  topicId: string;
  difficulty: Difficulty;
  status: Progress;
  bookmarked: boolean;
  accessible: boolean;
  lockReason: "premium_required" | "quota_exhausted" | null;
}

export interface BankCursor { bankNumber: number; id: string }
export interface BankPage {
  items: BankItem[];
  total: number;
  access: AccessInfo;
  next: BankCursor | null;
}
export type BankFilters = Pick<RpcArgs<"bank_page">,
  "subject_id" | "topic_ids" | "difficulty" | "status" | "bookmarked" | "search" | "bank_number">;

export async function getBankPage(filters: BankFilters, cursor?: BankCursor, signal?: AbortSignal): Promise<BankPage> {
  const result = contentFields(await rpc("bank_page", {
    ...filters, after_bank_number: cursor?.bankNumber, after_id: cursor?.id,
  }, signal));
  const next = contentFields(result.next_cursor);
  return {
    items: list(result.items, (item): BankItem => {
      const row = contentFields(item);
      return {
        id: id(row.id), bankNumber: integer(row.bankNumber), subject: oneOf(row.subject, subjectCodes),
        subjectId: id(row.subjectId), topicId: id(row.topicId), difficulty: oneOf(row.difficulty, difficulties),
        status: oneOf(row.status, progressStates), bookmarked: flag(row.bookmarked), accessible: flag(row.accessible),
        lockReason: row.lockReason === null ? null : oneOf(row.lockReason, ["premium_required", "quota_exhausted"] as const),
      };
    }),
    total: integer(result.total), access: readAccess(result.access),
    next: result.next_cursor === null ? null : { id: id(next.id), bankNumber: integer(next.bankNumber) },
  };
}

export async function getBankTaxonomy(signal?: AbortSignal) {
  const result = contentFields(await rpc("bank_taxonomy", {}, signal));
  return {
    subjects: list(result.subjects, (value) => {
      const row = contentFields(value);
      return { id: id(row.id), code: oneOf(row.code, subjectCodes), title: text(row.title) };
    }),
    topics: list(result.topics, (value) => {
      const row = contentFields(value);
      return { id: id(row.id), code: text(row.code), title: text(row.title), subjectId: id(row.subjectId),
        parentId: row.parentId === null ? null : id(row.parentId) };
    }),
  };
}

export interface PublicQuestion {
  id: string;
  revisionId: string;
  subject: SubjectCode;
  topicId: string | null;
  difficulty: Difficulty;
  prompt: SafeBlock[];
  options: { id: string; content: SafeBlock[] }[];
}

export function readPublicQuestion(value: Json): PublicQuestion {
  const row = contentFields(value);
  const options = list(row.options, (value) => {
    const option = contentFields(value);
    return { id: id(option.id), content: readSafeBlocks(option.content) };
  });
  if (options.length < 2 || options.length > 6 || new Set(options.map((option) => option.id)).size !== options.length) throw invalid();
  return {
    id: id(row.id), revisionId: id(row.revisionId), subject: oneOf(row.subject, subjectCodes),
    topicId: row.topicId === null ? null : id(row.topicId), difficulty: oneOf(row.difficulty, difficulties),
    prompt: readSafeBlocks(row.prompt), options,
  };
}

interface PracticeFeedback {
  selectedOptionId: string;
  correct: boolean;
  correctOptionId: string | null;
  explanation: SafeBlock[];
}
function readFeedback(value: Json | undefined): PracticeFeedback | null {
  if (value == null) return null;
  const row = contentFields(value);
  return { selectedOptionId: id(row.selectedOptionId), correct: flag(row.correct),
    correctOptionId: row.correctOptionId === null ? null : id(row.correctOptionId),
    explanation: readSafeBlocks(row.explanation, true) };
}

type PracticeMode = "bank" | "generated" | "fixed" | "adaptive";
interface PracticeItem {
  id: string;
  position: number;
  revision: number;
  selection: string | null;
  question: PublicQuestion | null;
  feedback: PracticeFeedback | null;
}
export interface PracticeSession {
  id: string;
  mode: PracticeMode;
  status: "open" | "completed" | "abandoned" | "expired";
  revision: number;
  position: number;
  expiresAt: string;
  stageId: string | null;
  stageTitle: string | null;
  thresholdBp: number | null;
  adaptiveReasons: { questionId: string; reason: string; evidence: number }[];
  items: PracticeItem[];
  score: { correct: number; total: number; answered: number; stagePassed: boolean | null } | null;
}
export function readPractice(value: Json): PracticeSession {
  const row = contentFields(value);
  const items = list(row.items, (value): PracticeItem => {
    const item = contentFields(value);
    return { id: id(item.itemId), position: integer(item.position), revision: integer(item.itemRevision),
      selection: item.draftOptionId === null ? null : id(item.draftOptionId),
      question: item.question === null ? null : readPublicQuestion(item.question),
      feedback: readFeedback(item.checked) };
  });
  const position = integer(row.position);
  if (items.length < 1 || items.length > 50 || position >= items.length ||
    items.some((item, index) => item.position !== index)) throw invalid();
  const score = contentFields(row.score);
  return {
    id: id(row.sessionId), mode: oneOf(row.mode, ["bank", "generated", "fixed", "adaptive"]),
    status: oneOf(row.status, ["open", "completed", "abandoned", "expired"]), position,
    revision: integer(row.revision), expiresAt: text(row.expiresAt),
    stageId: row.stageId === null ? null : id(row.stageId),
    stageTitle: row.stageTitle == null ? null : text(row.stageTitle),
    thresholdBp: row.thresholdBp === null ? null : integer(row.thresholdBp),
    adaptiveReasons: row.adaptiveReasons == null ? [] : list(row.adaptiveReasons, (item) => {
      const value = contentFields(item);
      return { questionId: id(value.question_id), reason: text(value.reason), evidence: integer(value.evidence_count) };
    }),
    items, score: row.score === null ? null : { correct: integer(score.correct), total: integer(score.total),
      answered: integer(score.answered), stagePassed: score.stagePassed === null ? null : flag(score.stagePassed) },
  };
}

export type PracticeStart = RpcArgs<"start_practice">;
export async function startPracticeSession(args: PracticeStart) {
  const result = contentFields(await rpc("start_practice", args));
  return { session: readPractice(result.session), access: readAccess(result.access) };
}
export async function resumePracticeSession(sessionId?: string, signal?: AbortSignal) {
  const result = await rpc("resume_practice", { session_id: sessionId }, signal);
  return result === null ? null : readPractice(result);
}
export async function setPracticePosition(session: PracticeSession, position: number, requestId: string) {
  return readPractice(await rpc("set_practice_position", { session_id: session.id, position,
    expected_revision: session.revision, request_id: requestId }));
}
export async function finishPracticeSession(session: PracticeSession, acceptUnanswered: boolean, requestId: string) {
  return readPractice(await rpc("finish_practice", { session_id: session.id, accept_unanswered: acceptUnanswered,
    expected_revision: session.revision, request_id: requestId }));
}
function readItemMutation(value: Json) {
  const row = contentFields(value);
  return { id: id(row.itemId), revision: integer(row.itemRevision),
    selection: row.draftOptionId === null ? null : id(row.draftOptionId), feedback: readFeedback(row.checked) };
}
export async function savePracticeChoice(sessionId: string, item: PracticeItem, optionId: string, requestId: string) {
  return readItemMutation(await rpc("save_practice_draft", { session_id: sessionId, item_id: item.id,
    selected_option_id: optionId, expected_revision: item.revision, request_id: requestId }));
}
export async function checkPracticeChoice(sessionId: string, item: PracticeItem, requestId: string) {
  if (!item.question || !item.selection) throw new ApiError("VALIDATION_ERROR");
  return readItemMutation(await rpc("check_practice_answer", { session_id: sessionId, item_id: item.id,
    question_revision_id: item.question.revisionId, selected_option_id: item.selection,
    expected_item_revision: item.revision, request_id: requestId }));
}
export async function saveBookmark(questionId: string, desired: boolean, requestId: string) {
  const result = contentFields(await rpc("set_bookmark", { question_id: questionId, desired, request_id: requestId }));
  return flag(result.bookmarked);
}
export async function reportPracticeQuestion(item: PracticeItem, reason: string, detail: string, requestId: string) {
  if (!item.question) throw new ApiError("VALIDATION_ERROR");
  const result = contentFields(await rpc("report_question", { item_id: item.id, revision_id: item.question.revisionId,
    reason_code: reason, detail, request_id: requestId }));
  return id(result.id);
}
export async function getPracticeHistory(signal?: AbortSignal) {
  const result = contentFields(await rpc("practice_history", {}, signal));
  return list(result.items, (value) => {
    const row = contentFields(value);
    return { id: id(row.id), mode: oneOf(row.mode, ["bank", "generated", "fixed", "adaptive"]),
      status: oneOf(row.status, ["completed", "abandoned", "expired"]), finishedAt: text(row.finished_at),
      correct: row.correct === null ? null : integer(row.correct), total: row.total === null ? null : integer(row.total) };
  });
}
