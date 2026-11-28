import type {
  PracticeAnswer,
  Question,
  PracticeSession,
} from "../domain/types";
import { subjects } from "../data/demo";
import { pct } from "../domain/selectors";
import { go } from "../app/navigation";
import { QuestionBank } from "./bank";
import {
  safe,
  keyed,
  tag,
  btn,
  bar,
  metric,
  header,
  icon,
} from "../components/ui";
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
  if (!ui.practice) return QuestionBank();
  let p = ui.practice,
    q = p.qs[p.index],
    a: Partial<PracticeAnswer> = p.answers[p.index] || {},
    marked = store.db.bookmarks.includes(q.id);
  if (p.finished) {
    let r = p.result;
    return (
      <>
        <div className={"wrap"}>
          {header(
            "Session complete",
            "Your results",
            "Review your progress and continue preparing.",
          )}
          <div className={"card"} style={{ maxWidth: "700px" }}>
            <div className={"eyebrow"}>{"RAW PRACTICE RESULT"}</div>
            <div className={"metric"} style={{ fontSize: "58px" }}>
              {r.right}{" "}
              <small>
                {"/ "}
                {r.total}
              </small>
            </div>
            {bar(pct(r.right, r.total), true)}
            <p className={"muted"} style={{ margin: "20px 0" }}>
              {r.answered}
              {" checked · "}
              {r.right}
              {" correct · "}
              {r.total - r.answered}
              {" unanswered"}
            </p>
            {p.type === "stage" ? (
              <>
                <div className={"notice"}>
                  {store.db.done.includes(p.stageId)
                    ? "Milestone completed. Next stage unlocked."
                    : "Reach 75% to complete this milestone."}
                </div>
              </>
            ) : (
              ""
            )}
            <div className={"row wraprow"} style={{ marginTop: "20px" }}>
              {btn(
                "Return to " +
                  (p.origin === "path" ? "Practice Path" : "Question Bank"),
                (event: any) => {
                  go(p.origin);
                },
                "primary",
                {},
              )}
              {btn(
                "Retry",
                (event: any) => {
                  retryPractice();
                },
                "outline",
                {},
              )}
            </div>
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Practice session",
          safe(p.title),
          "Choose an answer. Feedback is available immediately after checking.",
          btn(
            <>
              {icon("back", 14)}
              {" Back"}
            </>,
            (event: any) => {
              go(p.origin);
            },
            "outline",
            {},
          ),
        )}
        <div className={"main-split"}>
          <div className={"card"}>
            <div className={"row between wraprow"}>
              <div className={"chips"}>
                {tag(subjects[q.subject])}
                {tag(safe(q.topic))}
                {tag(q.difficulty)}
              </div>
              <button
                className={"btn outline smallbtn"}
                onClick={(event: any) => {
                  bookmark(q.id);
                }}
              >
                {icon("bookmark", 15)} {marked ? "Saved" : "Save"}
              </button>
            </div>
            <button
              className={"textbtn"}
              style={{ marginTop: "12px" }}
              onClick={(event: any) => {
                reportQuestion();
              }}
            >
              {"Report an issue"}
            </button>
            <p className={"small muted"} style={{ marginTop: "17px" }}>
              {"Question "}
              {p.index + 1}
              {" of "}
              {p.qs.length}
              {" · "}
              {safe(q.id)}
            </p>
            <div className={"question"}>{safe(q.prompt)}</div>
            <div className={"answers"}>
              {keyed(
                q.options.map((o, i) => (
                  <>
                    <button
                      className={
                        "answer " +
                        (a.checked
                          ? i === q.answer
                            ? "correct"
                            : a.choice === i
                              ? "wrong"
                              : ""
                          : a.choice === i
                            ? "selected"
                            : "")
                      }
                      onClick={(event: any) => {
                        setPracticeOption(i);
                      }}
                      {...(a.checked ? { disabled: true } : {})}
                    >
                      <span className={"letter"}>
                        {String.fromCharCode(65 + i)}
                      </span>
                      <span>{safe(o)}</span>
                    </button>
                  </>
                )),
              )}
            </div>
            {a.checked ? (
              <>
                <div className={"explain " + (a.correct ? "" : "wrong")}>
                  <b>
                    {a.correct ? "Correct answer" : "Not quite — here’s why"}
                  </b>
                  <p style={{ marginTop: "5px" }}>{safe(q.explanation)}</p>
                </div>
              </>
            ) : (
              ""
            )}
            <div className={"line"}></div>
            <div className={"row between wraprow"}>
              {btn(
                "Previous",
                (event: any) => {
                  stepPractice(-1);
                },
                "outline",
                p.index ? {} : { disabled: true },
              )}
              <div className={"row wraprow"}>
                {a.checked
                  ? btn(
                      p.index === p.qs.length - 1 && !p.browse ? (
                        "Finish practice"
                      ) : (
                        <>
                          {"Next question "}
                          {icon("arrow", 14)}
                        </>
                      ),
                      p.index === p.qs.length - 1 && !p.browse
                        ? (event: any) => {
                            finishPractice();
                          }
                        : (event: any) => {
                            stepPractice(1);
                          },
                      "primary",
                      p.index === p.qs.length - 1 && p.browse
                        ? { disabled: true }
                        : {},
                    )
                  : btn(
                      "Check answer",
                      (event: any) => {
                        checkPractice();
                      },
                      "primary",
                      a.choice === undefined ? { disabled: true } : {},
                    )}
              </div>
            </div>
          </div>
          <div className={"stack"}>
            <div className={"card"}>
              <div className={"row between"}>
                <h3>{"Session progress"}</h3>
                {tag(
                  Object.values(p.answers).filter((a) => a.checked).length +
                    " / " +
                    p.qs.length,
                )}
              </div>
              <div style={{ margin: "15px 0" }}>
                {bar(
                  pct(
                    Object.values(p.answers).filter((a) => a.checked).length,
                    p.qs.length,
                  ),
                  true,
                )}
              </div>
              <div className={"palette"}>
                {keyed(
                  p.qs.map((q, i) => (
                    <>
                      <button
                        className={
                          "qnum " +
                          (p.index === i
                            ? "current"
                            : p.answers[i]?.checked
                              ? p.answers[i].correct
                                ? "good"
                                : "bad"
                              : "")
                        }
                        onClick={(event: any) => {
                          jumpPractice(i);
                        }}
                      >
                        {i + 1}
                      </button>
                    </>
                  )),
                )}
              </div>
              {!p.browse ? (
                <>
                  <div className={"line"}></div>
                  {btn(
                    "Finish session",
                    (event: any) => {
                      finishPractice();
                    },
                    "outline",
                    { style: { width: "100%" } },
                  )}
                </>
              ) : (
                ""
              )}
            </div>
            <div className={"notice"}>
              {
                "Learning mode · grading and explanations are immediate. Mock Tests use a separate timed mode."
              }
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function retryPractice() {
  let p = ui.practice;
  startPractice(p.qs, p.title, p.origin, p.type, p.stageId, 0, p.browse);
}
