import type {
  PracticeAnswer,
  Question,
  PracticeSession,
} from "../domain/types";
import { subjects } from "../data/demo";
import { go } from "../app/navigation";
import { QuestionBank } from "./bank";
import { PracticeScoreView, PracticeView } from "./PracticeView";
import { safe, btn } from "../components/ui";
import {
  store,
  ui,
  save,
  render,
  showModal,
  closeModal,
  toast,
} from "../app/store";

export function startPractice(
  qs,
  title,
  origin,
  type,
  stageId: string | null = null,
  index = 0,
  browse = false,
) {
  ui.practice = {
    qs: structuredClone(qs),
    title,
    origin,
    type,
    stageId,
    index,
    browse,
    answers: {},
    started: Date.now(),
    finished: false,
  };
  savePracticeSession();
  ui.view = "practice";
  render();
  window.scrollTo(0, 0);
}

export function savePracticeSession() {
  if (ui.practice && !ui.practice.browse) {
    store.db.pendingPractice = ui.practice.finished
      ? null
      : structuredClone(ui.practice);
    save();
  }
}

export function resumePractice() {
  if (store.db.pendingPractice) {
    ui.practice = structuredClone(store.db.pendingPractice);
    ui.practice.started = Date.now();
    ui.view = "practice";
    render();
    window.scrollTo(0, 0);
  }
}

export function setPracticeOption(i) {
  if (ui.practice.answers[ui.practice.index]?.checked) return;
  ui.practice.answers[ui.practice.index] = { choice: i, checked: false };
  savePracticeSession();
  render();
}

export function checkPractice() {
  let p = ui.practice,
    q = p.qs[p.index],
    a = p.answers[p.index];
  if (!a || a.checked) return;
  a.checked = true;
  a.correct = a.choice === q.answer;
  store.db.attempts.push({
    id: q.id,
    subject: q.subject,
    topic: q.topic,
    correct: a.correct,
    source: p.type,
    date: new Date().toISOString(),
    seconds: Math.max(1, Math.round((Date.now() - p.started) / 1000)),
  });
  savePracticeSession();
  save();
  render();
}

export function stepPractice(delta) {
  if (!ui.practice) return;
  ui.practice.index = Math.max(
    0,
    Math.min(ui.practice.qs.length - 1, ui.practice.index + delta),
  );
  ui.practice.started = Date.now();
  savePracticeSession();
  render();
  window.scrollTo({ top: 0, behavior: "auto" });
}

export function jumpPractice(i) {
  ui.practice.index = i;
  ui.practice.started = Date.now();
  savePracticeSession();
  render();
}

export function reportQuestion() {
  let q = ui.practice?.qs[ui.practice.index];
  if (!q) return;
  showModal(
    <>
      <h2>{"Report a question"}</h2>
      <p className={"muted small"}>
        {"This is a local prototype report for "}
        {safe(q.id)}
        {"."}
      </p>
      <form
        className={"stack"}
        style={{ marginTop: "14px" }}
        onSubmit={(event: any) => {
          event.preventDefault();
          saveReport(event.currentTarget);
        }}
      >
        <div className={"field"}>
          <label>{"What is wrong?"}</label>
          <textarea
            name={"reason"}
            required={true}
            maxLength={1000}
            defaultValue={""}
          ></textarea>
        </div>
        {btn(
          "Save report",
          (event: any) => {
            void 0;
          },
          "primary",
          { type: "submit" },
        )}
      </form>
    </>,
  );
}

export function saveReport(form) {
  store.db.reports.push({
    id: ui.practice.qs[ui.practice.index].id,
    reason: String(new FormData(form).get("reason") ?? ""),
    date: new Date().toISOString(),
  });
  save();
  closeModal();
  toast("Report saved locally.");
}

export function bookmark(id) {
  store.db.bookmarks = store.db.bookmarks.includes(id)
    ? store.db.bookmarks.filter((x) => x !== id)
    : store.db.bookmarks.concat(id);
  save();
  render();
}

export function finishPractice() {
  let p = ui.practice,
    checked = Object.values(p.answers).filter((a) => a.checked),
    right = checked.filter((a) => a.correct).length;
  if (!checked.length) return toast("Check at least one answer.");
  p.finished = true;
  p.result = { right, answered: checked.length, total: p.qs.length };
  if (
    p.type === "stage" &&
    right / p.qs.length >= 0.75 &&
    !store.db.done.includes(p.stageId)
  ) {
    store.db.done.push(p.stageId);
    save();
  }
  savePracticeSession();
  render();
}

export function PracticeSessionPage() {
  const practice = ui.practice;
  if (!practice) return QuestionBank();
  const back = () => go(practice.origin);
  if (practice.finished) {
    const result = practice.result;
    return <PracticeScoreView correct={result.right} total={result.total} answered={result.answered}
      returnTo={practice.origin === "path" ? "Practice Path" : "Question Bank"} onBack={back}
      onRetry={retryPractice} stageNotice={practice.type === "stage" &&
        (store.db.done.includes(practice.stageId) ? "Milestone completed. Next stage unlocked." :
          "Reach 75% to complete this milestone.")} />;
  }
  const question = practice.qs[practice.index];
  const answer: Partial<PracticeAnswer> = practice.answers[practice.index] ?? {};
  return <PracticeView title={practice.title} index={practice.index}
    subject={subjects[question.subject]} topic={question.topic} difficulty={question.difficulty}
    questionLabel={question.id} prompt={question.prompt}
    options={question.options.map((text, index) => ({ id: String(index), body: text }))}
    selected={answer.choice === undefined ? null : String(answer.choice)}
    feedback={answer.checked ? { correct: answer.correct, optionId: String(question.answer), explanation: question.explanation } : undefined}
    items={practice.qs.map((item, index) => ({ id: item.id, tone: practice.answers[index]?.checked ?
      practice.answers[index].correct ? "good" : "bad" : "" }))}
    attempted={Object.values(practice.answers).filter((item) => item.checked).length}
    marked={store.db.bookmarks.includes(question.id)} onBookmark={() => bookmark(question.id)}
    onReport={reportQuestion} onBack={back} onJump={jumpPractice}
    onChoose={(optionId) => setPracticeOption(Number(optionId))} onCheck={checkPractice}
    onFinish={practice.browse ? undefined : finishPractice} />;
}

export function retryPractice() {
  let p = ui.practice;
  startPractice(p.qs, p.title, p.origin, p.type, p.stageId, 0, p.browse);
}
