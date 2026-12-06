import { readAccess } from "./account";
import { ApiError } from "./apiError";
import { contentFields, readSafeBlocks, uuid } from "./content";
import type { Json } from "./database";
import { readPublicQuestion, type PublicQuestion } from "./practice";
import { rpc, type RpcArgs } from "./rpc";

const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
const kinds = ["full","math","thinking","custom"] as const;
const states = ["active","between","completed","abandoned","revoked"] as const;
export type ExamKind = typeof kinds[number];
export type ExamState = typeof states[number];
export type ExamFilter = "all" | "wrong" | "flagged" | "skipped";
function id(value: Json): string {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
}
function text(value: Json): string {
  if (typeof value !== "string") throw invalid();
  return value;
}
function integer(value: Json): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function date(value: Json): string {
  const stringValue = text(value);
  if (!Number.isFinite(Date.parse(stringValue))) throw invalid();
  return stringValue;
}
function list<T>(value: Json, parse: (entry: Json) => T): T[] {
  if (!Array.isArray(value)) throw invalid();
  return value.map(parse);
}
function oneOf<T extends string>(value: Json, variants: readonly T[]): T {
  if (!variants.includes(value as T)) throw invalid();
  return value as T;
}
function spec(value: Json) {
  const row = contentFields(value);
  return { title: text(row.title), durationSeconds: integer(row.durationSeconds), count: integer(row.count) };
}
function score(value: Json) {
  const row = contentFields(value);
  const correct = integer(row.correct), total = integer(row.total), answered = integer(row.answered);
  if (!total || correct > answered || answered > total) throw invalid();
  return { correct, total, answered, skipped: total - answered };
}
function itemReceipt(value: Json) {
  const row = contentFields(value);
  if (typeof row.flagged !== "boolean") throw invalid();
  return { id: id(row.itemId), choice: row.chosenOptionId === null ? null : id(row.chosenOptionId),
    flagged: row.flagged, revision: integer(row.itemRevision) };
}

export interface ExamItem extends ReturnType<typeof itemReceipt> { question: PublicQuestion | null }
export interface ExamSnapshot {
  id: string;
  title: string;
  paperId: string | null;
  status: ExamState;
  kind: ExamKind;
  revision: number;
  sectionCount: number;
  nextStartAt: string | null;
  serverNow: string;
  upcoming: ReturnType<typeof spec> | null;
  section: { id: string; title: string; position: number; revision: number; index: number; startedAt: string;
    deadline: string; items: ExamItem[] } | null;
}

export function readExam(value: Json): ExamSnapshot {
  const row = contentFields(value);
  const section = contentFields(row.section);
  const sectionCount = integer(row.sectionCount);
  const status = oneOf(row.status, states);
  const current = row.section === null ? null : {
    id: id(section.id), title: text(section.title), position: integer(section.position), revision: integer(section.revision),
    index: integer(section.currentPosition), startedAt: date(section.startedAt), deadline: date(section.deadline),
    items: list(section.items, (value) => {
      const payload = contentFields(value);
      return { ...itemReceipt(payload), question: payload.question === null ? null : readPublicQuestion(payload.question) };
    }),
  };
  if (sectionCount < 1 || sectionCount > 2 || (current && (status !== "active" || !current.items.length ||
    current.items.length > 60 || current.index >= current.items.length || current.position >= sectionCount))) throw invalid();
  return { id: id(row.attemptId), title: text(row.title), paperId: row.paperId === null ? null : id(row.paperId),
    status, kind: oneOf(row.kind,kinds), revision: integer(row.revision), sectionCount, serverNow: date(row.serverNow),
    nextStartAt: row.nextStartAt === null ? null : date(row.nextStartAt),
    upcoming: row.upcomingSection == null ? null : spec(row.upcomingSection), section: current };
}

export async function listMockTests(kind?: string, after?: string, signal?: AbortSignal) {
  const result = contentFields(await rpc("list_mocks", { kind_filter: kind, after_id: after }, signal));
  return {
    items: list(result.items, (value) => {
      const row = contentFields(value);
      const latest = contentFields(row.latest_score);
      return { id: id(row.id), kind: oneOf(row.kind, kinds), title: text(row.title), description: text(row.description),
        sections: list(row.sections,spec), preview: row.preview_enabled === true,
        lock: row.lock_reason === null ? null : text(row.lock_reason),
        latest: row.latest_score == null ? null : { id: id(latest.attemptId),
          correct: integer(latest.correct), total: integer(latest.total) } };
    }),
    access: readAccess(result.access), next: result.next_cursor === null ? null : id(result.next_cursor),
  };
}

export async function resumeExam(attemptId?: string, signal?: AbortSignal) {
  const result = await rpc("resume_mock", { attempt_id: attemptId }, signal);
  return result === null ? null : readExam(result);
}
export async function startMockTest(paperId: string,requestId: string) {
  return readExam(contentFields(await rpc("start_mock", { paper_id: paperId, request_id: requestId })).exam);
}
export type CustomMockRequest = Omit<RpcArgs<"start_custom_mock">,"request_id">;
export async function startCustomTest(settings: CustomMockRequest,requestId: string) {
  return readExam(contentFields(await rpc("start_custom_mock",{ ...settings,request_id: requestId })).exam);
}
export async function saveExamChoice(exam: ExamSnapshot,item: ExamItem,choice: string | null,requestId: string) {
  return itemReceipt(await rpc("save_exam_answer",{ attempt_id: exam.id,section_id: exam.section.id,item_id: item.id,
    option_id: choice,expected_item_revision: item.revision,request_id: requestId }));
}
export async function saveExamFlag(exam: ExamSnapshot,item: ExamItem,requestId: string) {
  return itemReceipt(await rpc("set_exam_flag",{ attempt_id: exam.id,section_id: exam.section.id,item_id: item.id,
    flagged: !item.flagged,expected_item_revision: item.revision,request_id: requestId }));
}
export async function jumpExam(exam: ExamSnapshot,position: number,requestId: string) {
  return readExam(await rpc("set_exam_position",{ attempt_id: exam.id,section_id: exam.section.id,
    position,expected_section_revision: exam.section.revision,request_id: requestId }));
}
export async function submitExamSection(exam: ExamSnapshot,requestId: string) {
  return readExam(await rpc("submit_exam_section",{ attempt_id: exam.id,section_id: exam.section.id,
    expected_section_revision: exam.section.revision,request_id: requestId }));
}
export async function startNextExamSection(exam: ExamSnapshot,requestId: string) {
  return readExam(await rpc("start_next_section", { attempt_id: exam.id, expected_revision: exam.revision, request_id: requestId }));
}
export async function finalizeExam(exam: ExamSnapshot,requestId: string) {
  return readExam(await rpc("finalize_mock",{ attempt_id: exam.id,confirm_unanswered: true,request_id: requestId }));
}
export async function abandonExam(exam: ExamSnapshot,requestId: string) {
  return readExam(await rpc("abandon_mock",{ attempt_id: exam.id,expected_revision: exam.revision,request_id: requestId }));
}
export async function readExamResult(examId: string,signal?: AbortSignal) {
  const result = contentFields(await rpc("get_mock_result",{ attempt_id: examId },signal));
  return { ...score(result), sections: list(result.sections,(value) => {
    const row = contentFields(value);
    return { title: text(row.title),...score(row) };
  }), kind: oneOf(result.kind,kinds), completedAt: date(result.completedAt), retake: result.retake === true };
}
export async function readExamReview(examId: string, filter: ExamFilter, after?: number,signal?: AbortSignal, pageSize?: number) {
  const result = contentFields(await rpc("get_mock_review",{ attempt_id: examId,filter,after_index: after,page_size: pageSize },signal));
  return { items: list(result.items,(value) => {
    const row = contentFields(value);
    return { id: id(row.itemId), title: text(row.sectionTitle), flagged: row.flagged === true, correct: row.correct === true,
      choice: row.selectedOptionId === null ? null : id(row.selectedOptionId),
      correctChoice: row.correctOptionId === null ? null : id(row.correctOptionId),
      question: row.question === null ? null : readPublicQuestion(row.question),
      explanation: readSafeBlocks(row.explanation,true), correction: row.correctionNotice === null ? null : text(row.correctionNotice) };
  }), next: result.next_cursor === null ? null : integer(result.next_cursor) };
}
export async function getExamHistory(signal?: AbortSignal) {
  const result = contentFields(await rpc("mock_history",{},signal));
  return list(result.items,(value) => {
    const row = contentFields(value);
    return { id: id(row.id), kind: oneOf(row.kind,kinds), title: row.title === null ? "Custom practice test" : text(row.title),
      finishedAt: date(row.finished_at), retake: row.retake === true, correct: integer(row.correct_count), total: integer(row.total_count) };
  });
}
