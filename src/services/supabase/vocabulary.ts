import { readAccess } from "./account";
import { contentFields, readSafeBlocks, uuid } from "./content";
import type { Json } from "./database";
import { ApiError } from "./apiError";
import { rpc } from "./rpc";

export type VocabularyMode = "mixed" | "cards" | "context" | "review";
export type VocabularyMinutes = 5 | 10;
export const vocabularyPracticeStates = ["new", "still_learning", "known", "learned", "needs_review"] as const;
export type VocabularyPracticeState = typeof vocabularyPracticeStates[number];
export type WordCursor = { term: string; id: string };
const modes = ["mixed", "cards", "context", "review"] as const;
const statuses = ["open", "completed", "expired", "revoked"] as const;
const invalid = () => new ApiError("TEMPORARY_UNAVAILABLE");
const fields = contentFields;
const learningLabels: Record<string, string> = {
  known: "Known", learned: "Learned", needs_review: "Needs review", still_learning: "Still learning",
};
const learningLabel = (value: Json) => typeof value === "string" ? learningLabels[value] : undefined;

function id(value: Json) {
  if (typeof value !== "string" || !uuid.test(value)) throw invalid();
  return value;
}
function string(value: Json) {
  if (typeof value !== "string") throw invalid();
  return value;
}
function count(value: Json) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function date(value: Json) {
  const result = string(value);
  if (!Number.isFinite(Date.parse(result))) throw invalid();
  return result;
}
function list<T>(value: Json, parse: (entry: Json) => T): T[] {
  if (!Array.isArray(value)) throw invalid();
  return value.map(parse);
}

function item(value: Json) {
  const row = fields(value);
  const context = fields(row.context), revealed = fields(row.revealed), checked = fields(row.checked);
  if (row.known !== null && typeof row.known !== "boolean") throw invalid();
  return {
    id: id(row.itemId), term: row.term === null ? null : string(row.term), known: row.known,
    meaning: row.revealed === null ? null : {
      definition: string(revealed.definition), translation: string(revealed.translation),
      examples: readSafeBlocks(revealed.examples, true),
    },
    context: row.context === null ? null : {
      id: id(context.id), prompt: readSafeBlocks(context.prompt),
      options: list(context.options, (value) => {
        const option = fields(value);
        return { id: id(option.id), content: readSafeBlocks(option.content) };
      }),
    },
    answer: row.checked === null ? null : {
      correct: checked.correct === true, selected: id(checked.selectedOptionId), key: id(checked.correctOptionId),
      explanation: readSafeBlocks(checked.explanation, true),
    },
  };
}

function session(value: Json) {
  if (value === null) return null;
  const row = fields(value), result = fields(row.result);
  if (!modes.includes(row.mode as VocabularyMode) || !statuses.includes(row.status as typeof statuses[number]) ||
    (row.minutes !== 5 && row.minutes !== 10)) throw invalid();
  const items = list(row.items, item), position = count(row.position);
  if (row.status === "open" && !items[position]) throw invalid();
  return {
    id: id(row.id), mode: row.mode as VocabularyMode, minutes: row.minutes, status: row.status as typeof statuses[number],
    flow: row.flow === "recall" || row.flow === "phased" ? row.flow : "legacy",
    phase: row.phase === "test" ? "test" : "recall",
    position, revision: count(row.revision), deadline: date(row.deadline), now: date(row.serverNow), items,
    result: { seen: count(result.seen), recallKnown: count(result.recallKnown), recallReviewed: count(result.recallReviewed),
      contextAnswered: count(result.contextAnswered), contextCorrect: count(result.contextCorrect),
      nextDue: result.nextDue === null ? null : date(result.nextDue),
      outcomes: result.outcomes === undefined ? [] : list(result.outcomes, (entry) => {
        const outcome = fields(entry);
        return { term: string(outcome.term), status: learningLabel(outcome.status) ?? "Still learning" };
      }) },
  };
}

export type VocabularySession = NonNullable<ReturnType<typeof session>>;
export async function getVocabulary(signal?: AbortSignal) {
  const data = fields(await rpc("vocab_summary", {}, signal));
  return { available: count(data.available), due: count(data.due), newWords: count(data.new),
    mastered: count(data.mastered), learned: data.learned === undefined ? count(data.known) : count(data.learned),
    active: data.activeSessionId === null ? null : id(data.activeSessionId),
    access: readAccess(data.access) };
}
export async function listWords(search: string, dueOnly: boolean, after?: WordCursor, signal?: AbortSignal) {
  const data = fields(await rpc("vocab_page", {
    search: search.trim() || undefined, due_only: dueOnly, after_id: after?.id, after_term: after?.term,
  }, signal));
  const next = fields(data.next_cursor);
  return {
    items: list(data.items, (value) => {
      const row = fields(value);
      return { id: id(row.word_id), term: string(row.term), level: string(row.level), due: row.due_at ? date(row.due_at) : null,
        mastered: row.mastered === true,
        state: learningLabel(row.learning_status) ?? (row.seen_count ? "Still learning" : "New") };
    }),
    next: data.next_cursor === null ? null : { term: string(next.term), id: id(next.id) },
  };
}
export async function getVocabularyPracticeCounts(signal?: AbortSignal) {
  const data = fields(await rpc("vocab_practice_counts", {}, signal));
  return Object.fromEntries(vocabularyPracticeStates.map((state) =>
    [state, count(data[state] ?? 0)])) as Record<VocabularyPracticeState, number>;
}
export async function openVocabulary(mode: VocabularyMode, minutes: VocabularyMinutes, request_id: string,
  practiceStates?: VocabularyPracticeState[]) {
  return session(practiceStates
    ? await rpc("start_vocab_practice", { minutes, practice_states: practiceStates, request_id })
    : await rpc("start_vocab", { mode, minutes, request_id }));
}
export async function resumeVocabulary(session_id?: string, signal?: AbortSignal) {
  return session(await rpc("resume_vocab", { session_id }, signal));
}
export type VocabularyAction = { type: "reveal" } | { type: "recall"; known: boolean } |
  { type: "check"; option: string } | { type: "advance" } | { type: "finish" };
export async function updateVocabulary(current: VocabularySession, action: VocabularyAction, request_id: string) {
  const session_id = current.id;
  const active = current.items[current.position];
  if (action.type === "finish") return session(await rpc("finish_vocab", { session_id, request_id }));
  if (action.type === "advance") return session(await rpc("advance_vocab", {
    session_id, position: current.position + 1, expected_revision: current.revision, request_id,
  }));
  const target = { session_id, item_id: active.id, request_id };
  if (action.type === "reveal") await rpc("reveal_word", target);
  else if (action.type === "recall") await rpc("rate_recall", { ...target, known: action.known });
  else await rpc("check_context", { ...target, context_item_id: active.context.id, option_id: action.option });
  return resumeVocabulary(session_id);
}
