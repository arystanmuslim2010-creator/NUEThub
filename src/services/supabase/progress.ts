import { readAccess } from "./account";
import { ApiError } from "./apiError";
import { contentFields as fields } from "./content";
import type { Json } from "./database";
import { rpc, type RpcArgs } from "./rpc";

function valueText(value: Json) {
  if (typeof value !== "string") throw new ApiError("TEMPORARY_UNAVAILABLE");
  return value;
}
function number(value: Json) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ApiError("TEMPORARY_UNAVAILABLE");
  return value;
}
function nullableNumber(value: Json) { return value === null ? null : number(value); }
function list<T>(value: Json, convert: (element: Json) => T) {
  if (!Array.isArray(value)) throw new ApiError("TEMPORARY_UNAVAILABLE");
  return value.map(convert);
}
function subject(value: Json) {
  const data = fields(value);
  return { id: valueText(data.id), code: valueText(data.code), title: valueText(data.title),
    correct: number(data.correct), evidence: number(data.evidence) };
}
function score(value: Json) {
  const data = fields(value);
  return { id: valueText(data.id), kind: valueText(data.kind), format: data.format_id === null ? null : valueText(data.format_id),
    formatLabel: valueText(data.format_label),
    correct: number(data.correct_count), total: number(data.total_count), answered: number(data.answered_count),
    retake: data.retake === true, preview: data.preview === true, date: valueText(data.finished_at) };
}
function mocks(value: Json) {
  const data = fields(value);
  return { count: number(data.completed), latest: data.latest === null ? null : score(data.latest),
    best: list(data.best, score), recent: list(data.recent, score) };
}
function vocabulary(value: Json) {
  const data = fields(value);
  return { mastered: number(data.mastered), learned: data.learned === undefined ? number(data.mastered) : number(data.learned),
    due: number(data.due), streak: number(data.streak) };
}
export function mockKindLabel(kind: string) {
  return ({ full: "Full mock", math: "Mathematics", thinking: "CT + Problem Solving", custom: "Custom" })[kind] ?? kind;
}
export async function getDashboard(signal?: AbortSignal) {
  const row = fields(await rpc("get_dashboard", {}, signal));
  const exam = fields(row.examination), practice = fields(row.practice), daily = fields(row.daily);
  const stages = fields(row.stages), resume = fields(row.resume), recommendation = fields(row.recommendation);
  const optionalId = (value: Json) => value === null ? null : valueText(value);
  return { countdown: nullableNumber(exam.daysLeft), targetCorrect: nullableNumber(exam.goalCorrect),
    targetTotal: nullableNumber(exam.goalTotal), unique: number(practice.unique), firstAccuracy: nullableNumber(practice.firstAccuracy),
    subjects: list(practice.subjects, subject), daily: { completed: number(daily.completed), goal: number(daily.goal) },
    stages: { completed: number(stages.completed), total: number(stages.total), subjects: list(stages.subjects, (element) => {
      const entry = fields(element);
      return { id: valueText(entry.id), title: valueText(entry.title), total: number(entry.total), completed: number(entry.completed) };
    }) },
    adaptive: row.adaptive === true, mocks: mocks(row.mocks), vocabulary: vocabulary(row.vocab), access: readAccess(row.access),
    resume: { practice: optionalId(resume.practice), practiceMode: optionalId(resume.practiceMode),
      mock: optionalId(resume.mock), vocab: optionalId(resume.vocab) },
    recommendation: row.recommendation === null ? null : {
      subject: valueText(recommendation.subjectId), title: recommendation.mode === "adaptive" ?
        "Start adaptive practice" : valueText(recommendation.title),
    },
  };
}
export async function getAnalytics(filters: RpcArgs<"get_analytics">, signal?: AbortSignal) {
  const row = fields(await rpc("get_analytics", filters, signal)), practice = fields(row.practice);
  return { advanced: row.advanced === true, days: number(row.days), timezone: valueText(row.timezone),
    firstAccuracy: nullableNumber(practice.firstAccuracy), firstCount: number(practice.firstCount),
    unique: number(practice.unique), total: number(practice.total), averageSeconds: nullableNumber(practice.averageSeconds),
    subjects: list(row.subjects, subject), topics: list(row.topics, (element) => {
      const entry = fields(element);
      return { subject: valueText(entry.subject_id), id: entry.topic_id === null ? null : valueText(entry.topic_id),
        title: valueText(entry.title), correct: number(entry.correct), evidence: number(entry.evidence) };
    }),
    daily: list(row.daily, (element) => {
      const entry = fields(element);
      return { date: valueText(entry.day), checked: number(entry.checked),
        firstCount: entry.first_count === undefined ? null : number(entry.first_count),
        firstCorrect: entry.first_correct === undefined ? null : number(entry.first_correct) };
    }),
    mocks: mocks(row.mocks), vocabulary: vocabulary(row.vocab),
  };
}
