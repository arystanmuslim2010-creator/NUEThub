// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { store, ui } from "../src/app/store";
import { initial, localRepository } from "../src/services/localRepository";
import { allBank, studentStageFilter } from "../src/domain/selectors";
import {
  setAdaptive,
  startAdaptive,
  startStage,
  PracticePath,
} from "../src/features/path";
import {
  checkPractice,
  finishPractice,
  jumpPractice,
  setPracticeOption,
  resumePractice,
} from "../src/features/practice";
import { go } from "../src/app/navigation";
import {
  filterBank,
  filteredBank,
  resetFilters,
  QuestionBank,
} from "../src/features/bank";
import {
  startMock,
  examSelection,
  submitSection,
  nextExamSection,
  examFlag,
  checkExpiry,
  ExamPage,
} from "../src/features/mocks";
import {
  startVocab,
  cardFlip,
  cardRate,
  vPick,
  vCheck,
  advanceVocab,
  wordStats,
} from "../src/features/vocabulary";
import { adminBank } from "../src/features/admin";
import { Dashboard } from "../src/pages/Dashboard";
beforeEach(() => {
  localStorage.clear();
  store.db = structuredClone(initial);
  Object.assign(ui, {
    view: "dashboard",
    admin: false,
    adminTab: "overview",
    pathSubject: 0,
    practice: null,
    vsession: null,
    modal: null,
    mockFilter: "all",
    adminSearch: "",
    reviewFilter: "all",
  });
  window.scrollTo = vi.fn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  resetFilters();
});
afterEach(() => vi.restoreAllMocks());

describe("fixed and adaptive pathways", () => {
  it("does not overwrite fixed milestones when adaptive mode is toggled", () => {
    startStage(studentStageFilter()[0].id);
    for (let i = 0; i < ui.practice!.qs.length; i++) {
      jumpPractice(i);
      setPracticeOption(ui.practice!.qs[i].answer);
      checkPractice();
    }
    finishPractice();
    const completed = [...store.db.done];
    expect(completed).toHaveLength(1);
    setAdaptive();
    startAdaptive();
    expect(ui.practice!.type).toBe("adaptive");
    setAdaptive();
    expect(store.db.done).toEqual(completed);
  });
  it("persists and resumes the in-progress practice", () => {
    setAdaptive();
    startAdaptive();
    setPracticeOption(ui.practice!.qs[0].answer);
    checkPractice();
    const saved = localRepository.load();
    expect(saved.pendingPractice?.answers[0].correct).toBe(true);
    go("dashboard");
    resumePractice();
    expect(ui.practice?.answers[0].checked).toBe(true);
  });
});
describe("bank and exam", () => {
  it("filters and resets the 54-question demo bank", () => {
    expect(allBank()).toHaveLength(54);
    filterBank("subject", "0");
    expect(filteredBank()).toHaveLength(18);
    resetFilters();
    expect(filteredBank()).toHaveLength(54);
  });
  it("finishes a two-section full mock and retains the raw score", () => {
    startMock("M1");
    const e = store.db.exam!;
    expect(e.sections.map((s) => s.questions.length)).toEqual([30, 30]);
    examSelection(e.sections[0].questions[0].answer);
    examFlag();
    expect(e.flags[0]).toEqual([0]);
    const deadline = e.deadline;
    expect(localRepository.load().exam?.deadline).toBe(deadline);
    submitSection();
    expect(e.status).toBe("between");
    nextExamSection();
    examSelection(e.sections[1].questions[0].answer);
    submitSection();
    expect(e.status).toBe("results");
    expect(e.correct).toBe(2);
    expect(e.total).toBe(60);
    expect(store.db.mocks).toHaveLength(1);
  });
  it("automatically submits an expired section", () => {
    startMock("M1");
    store.db.exam!.deadline = Date.now() - 100;
    checkExpiry();
    expect(store.db.exam!.status).toBe("between");
  });
});
it("masters vocabulary only after recall and correct context", () => {
  startVocab("mixed", 5);
  for (let i = 0; i < 5; i++) {
    cardFlip();
    cardRate(true);
  }
  expect(wordStats().mastered).toBe(0);
  expect(ui.vsession!.phase).toBe("context");
  for (let i = 0; i < 5; i++) {
    const w = ui.vsession!.words[ui.vsession!.index];
    vPick(
      w.options.findIndex((o) => o.toLowerCase() === w.answer.toLowerCase()),
    );
    vCheck();
    advanceVocab();
  }
  expect(wordStats().mastered).toBe(5);
  expect(ui.vsession!.finished).toBe(true);
});
it("renders actual React component trees, including bank rows and adaptive switch", () => {
  expect(renderToStaticMarkup(<Dashboard />)).toContain(
    "Prepare with purpose.",
  );
  expect(renderToStaticMarkup(<PracticePath />)).toContain('role="switch"');
  expect(renderToStaticMarkup(<QuestionBank />)).toContain("54 questions");
  const adminMarkup = renderToStaticMarkup(adminBank());
  expect(adminMarkup).toContain("<tbody>");
  expect(adminMarkup).toContain("B0-01");
  startMock("M1");
  expect(renderToStaticMarkup(<ExamPage />)).toContain("Question navigator");
});
