import type { Attempt, Question } from "./types";
import { bankSeed, stages, mockSeed, wordsSeed } from "../data/demo";
import { store } from "../app/store";

export const today = () => new Date().toLocaleDateString("en-CA");

export const merge = <T extends { id: string }>(a: T[], b: T[]): T[] => [
  ...a.filter((x) => !b.some((y) => y.id === x.id)),
  ...b,
];

export const allBank = () =>
  merge(bankSeed, store.db.custom)
    .filter((q) => !store.db.archived.includes(q.id))
    .sort((a, b) => bankNo(a) - bankNo(b));

export function bankNo(q: Question) {
  return (
    q.number ??
    (bankSeed.findIndex((x) => x.id === q.id) + 1 ||
      1000 + store.db.custom.findIndex((x) => x.id === q.id))
  );
}

export function nextBankNo() {
  return Math.max(54, ...store.db.custom.map(bankNo)) + 1;
}

export const allStages = () =>
  merge(stages, store.db.customStages)
    .filter((s) => !store.db.archived.includes(s.id))
    .sort(
      (a, b) =>
        (a.order ?? (stages.findIndex((s) => s.id === a.id) + 1 || 1000)) -
        (b.order ?? (stages.findIndex((s) => s.id === b.id) + 1 || 1000)),
    );

export const allMocks = () =>
  [...mockSeed, ...store.db.customMocks].filter(
    (m) => !store.db.archived.includes(m.id),
  );

export const allWords = () =>
  merge(wordsSeed, store.db.customWords).filter(
    (w) => !store.db.archived.includes(w.id),
  );

export const qHistory = (id) => store.db.attempts.filter((a) => a.id === id);

export const status = (id) => {
  let a = qHistory(id);
  return !a.length
    ? "unsolved"
    : a[0].correct
      ? "good"
      : a.some((x) => x.correct)
        ? "mixed"
        : "bad";
};

export const activeAttempts = () => store.db.attempts;

export const unique = () => new Set(store.db.attempts.map((a) => a.id)).size;

export const firstAttempts = () =>
  Object.values(
    store.db.attempts.reduce<Record<string, Attempt>>((acc, a) => {
      if (!acc[a.id]) acc[a.id] = a;
      return acc;
    }, {}),
  );

export const accuracy = (a: Attempt[]) =>
  a.length
    ? Math.round((a.filter((x) => x.correct).length / a.length) * 100)
    : null;

export const rate = () => accuracy(firstAttempts());

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export const fmt = (n) => Number(n).toLocaleString("en-US");

export function dailyCount() {
  return store.db.attempts.filter(
    (a) => a.date.slice(0, 10) === new Date().toISOString().slice(0, 10),
  ).length;
}

export function daysUntil() {
  if (!store.db.profile.date) return "Not set";
  return (
    Math.max(
      0,
      Math.ceil(
        (new Date(store.db.profile.date + "T23:59:59").getTime() - Date.now()) /
          86400000,
      ),
    ) + " days"
  );
}

export function bestMock() {
  return store.db.mocks.length
    ? store.db.mocks.reduce((a, b) =>
        b.correct / b.total > a.correct / a.total ? b : a,
      )
    : null;
}

export const baseStages = allStages;

export const studentStageFilter = () =>
  baseStages().filter((s) => s.questions.length > 0);
