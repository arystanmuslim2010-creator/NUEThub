import { subjects, math } from "../data/demo";
import { allBank, allMocks, status, pct } from "../domain/selectors";
import { go } from "../app/navigation";
import {
  safe,
  keyed,
  tag,
  btn,
  bar,
  metric,
  header,
  icon,
  FormSelect,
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

export function MockTests() {
  let list = allMocks().filter(
    (m) =>
      m.published &&
      (ui.mockFilter === "all" ||
        (ui.mockFilter === "solved" &&
          store.db.mocks.some((x) => x.mockId === m.id)) ||
        (ui.mockFilter === "unsolved" &&
          !store.db.mocks.some((x) => x.mockId === m.id)) ||
        ui.mockFilter === m.kind),
  );
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Exam readiness",
          "Mock Tests",
          "Full-length simulations and focused sections. Practice under time pressure.",
        )}
        {["active", "between"].includes(store.db.exam?.status) ? (
          <>
            <div
              className={"card row between wraprow"}
              style={{ marginBottom: "18px" }}
            >
              <div>
                <h3>{"Exam in progress"}</h3>
                <p className={"muted small"}>
                  {safe(store.db.exam.title)}
                  {" · "}
                  {store.db.exam.sections[store.db.exam.section].title}
                </p>
              </div>
              {btn(
                "Resume exam",
                (event: any) => {
                  openExam();
                },
                "primary",
                {},
              )}
            </div>
          </>
        ) : (
          ""
        )}
        <div className={"row wraprow between"}>
          <div className={"chips"}>
            {keyed(
              [
                ["all", "All tests"],
                ["solved", "Completed"],
                ["unsolved", "Not started"],
                ["full", "Full exam"],
                ["math", "Mathematics"],
                ["thinking", "CT + Problem Solving"],
              ].map(([v, l]) => (
                <>
                  <button
                    className={"chip " + (ui.mockFilter === v ? "active" : "")}
                    onClick={(event: any) => {
                      setMockFilter(v);
                    }}
                  >
                    {l}
                  </button>
                </>
              )),
            )}
          </div>
        </div>
        <div className={"section"}>
          <div className={"grid3"}>
            {list.length ? (
              keyed(
                list.map((m) => {
                  let hist = store.db.mocks.filter((x) => x.mockId === m.id),
                    last = hist.at(-1),
                    total = m.sections.reduce(
                      (a, s) => a + s.questions.length,
                      0,
                    ),
                    mins = m.sections.reduce((a, s) => a + s.duration / 60, 0);
                  return (
                    <>
                      <div className={"card"}>
                        <div className={"row between"}>
                          <div className={"iconbox"}>{icon("clock", 22)}</div>
                          {tag(
                            hist.length ? "Completed" : "Not started",
                            hist.length ? "good" : "",
                          )}
                        </div>
                        <h2 style={{ fontSize: "21px", margin: "17px 0 9px" }}>
                          {safe(m.title)}
                        </h2>
                        <div className={"chips"}>
                          {tag(mins + " min")}
                          {tag(total + " questions")}
                        </div>
                        <div className={"line"}></div>
                        <div className={"label"}>{"Latest raw result"}</div>
                        <div className={"metric"} style={{ marginTop: "9px" }}>
                          {last ? (
                            <>
                              {last.correct}{" "}
                              <small>
                                {"/ "}
                                {last.total}
                              </small>
                            </>
                          ) : (
                            "—"
                          )}
                        </div>
                        <div className={"row wraprow"}>
                          {btn(
                            hist.length ? "Retake" : "Start test",
                            (event: any) => {
                              startMock(m.id);
                            },
                            "primary",
                            {},
                          )}
                          {last
                            ? btn(
                                "Review",
                                (event: any) => {
                                  showPastExam(last.id);
                                },
                                "outline",
                                {},
                              )
                            : ""}
                        </div>
                      </div>
                    </>
                  );
                }),
              )
            ) : (
              <>
                <div className={"card empty"}>
                  {"No tests for this filter."}
                </div>
              </>
            )}
          </div>
        </div>
        <div className={"section"}>
          <div className={"card main-split"} style={{ alignItems: "center" }}>
            <div>
              <div className={"eyebrow"}>{"Custom simulation"}</div>
              <h2 style={{ margin: "8px 0" }}>
                {"Build your own practice test"}
              </h2>
              <p className={"muted"}>
                {
                  "Choose a section, question count and time limit. Uses published Question Bank content rather than reserved mock questions."
                }
              </p>
            </div>
            <div style={{ textAlign: "right" }}>
              {btn(
                <>
                  {"Customize "}
                  {icon("arrow", 15)}
                </>,
                (event: any) => {
                  customMockDialog();
                },
                "outline",
                {},
              )}
            </div>
          </div>
        </div>
        <div className={"section"}>
          <div className={"notice"}>
            {
              "Demo exams use simplified original questions. Scores are raw correct-answer counts; the official NUET standardized score is not estimated."
            }
          </div>
        </div>
      </div>
    </>
  );
}

export function setMockFilter(f) {
  ui.mockFilter = f;
  render();
}

export function customMockDialog() {
  showModal(
    <>
      <h2>{"Custom timed test"}</h2>
      <form
        onSubmit={(event: any) => {
          event.preventDefault();
          startCustomMock(event.currentTarget);
        }}
      >
        <div className={"field"}>
          <label>{"Subject"}</label>
          <FormSelect name={"subject"}>
            {keyed(
              subjects.map((s, i) => (
                <>
                  <option value={i}>{s}</option>
                </>
              )),
            )}
          </FormSelect>
        </div>
        <div className={"grid2"} style={{ marginTop: "14px" }}>
          <div className={"field"}>
            <label>{"Question count"}</label>
            <input
              name={"count"}
              type={"number"}
              min={"1"}
              max={"18"}
              defaultValue={"10"}
              required={true}
            />
          </div>
          <div className={"field"}>
            <label>{"Minutes"}</label>
            <input
              name={"minutes"}
              type={"number"}
              min={"1"}
              max={"60"}
              defaultValue={"20"}
              required={true}
            />
          </div>
        </div>
        <div className={"row between"} style={{ marginTop: "20px" }}>
          {btn(
            "Cancel",
            (event: any) => {
              closeModal();
            },
            "outline",
            { type: "button" },
          )}
          {btn(
            "Start",
            (event: any) => {
              void 0;
            },
            "primary",
            { type: "submit" },
          )}
        </div>
      </form>
    </>,
  );
}

export function startCustomMock(form) {
  let f = new FormData(form),
    s = +f.get("subject"),
    n = +f.get("count"),
    min = +f.get("minutes"),
    pool = allBank().filter((q) => q.subject === s && q.published);
  if (!pool.length) return toast("No questions available.");
  closeModal();
  createExam({
    id: "custom",
    title: "Custom · " + subjects[s],
    sections: [
      { title: subjects[s], duration: min * 60, questions: pool.slice(0, n) },
    ],
  });
}

export function startMock(id) {
  let m = allMocks().find((x) => x.id === id && x.published);
  if (m) createExam(m);
}

export function createExam(m) {
  if (["active", "between"].includes(store.db.exam?.status)) {
    if (!confirm("An exam is in progress. Abandon it and start another?"))
      return;
  }
  store.db.exam = {
    id: "E" + Date.now(),
    mockId: m.id,
    title: m.title,
    sections: structuredClone(m.sections),
    section: 0,
    index: 0,
    status: "active",
    deadline: Date.now() + m.sections[0].duration * 1000,
    answers: m.sections.map(() => ({})),
    flags: m.sections.map(() => []),
    started: Date.now(),
  };
  save();
  openExam();
}

export function openExam() {
  ui.admin = false;
  ui.view = "exam";
  ui.practice = null;
  checkExpiry();
  render();
  window.scrollTo(0, 0);
}

export function examSelection(i) {
  let e = store.db.exam;
  if (!e || e.status !== "active" || Date.now() >= e.deadline) {
    checkExpiry();
    return;
  }
  e.answers[e.section][e.index] = i;
  save();
  render();
}

export function examClear() {
  let e = store.db.exam;
  if (e?.status === "active" && Date.now() < e.deadline) {
    delete e.answers[e.section][e.index];
    save();
    render();
  }
}

export function examJump(i) {
  let e = store.db.exam;
  if (e?.status === "active") {
    e.index = Math.max(
      0,
      Math.min(e.sections[e.section].questions.length - 1, i),
    );
    save();
    render();
  }
}

export function examFlag() {
  let e = store.db.exam;
  if (e?.status === "active") {
    let f = e.flags[e.section];
    e.flags[e.section] = f.includes(e.index)
      ? f.filter((x) => x !== e.index)
      : f.concat(e.index);
    save();
    render();
  }
}

export function remaining() {
  return Math.max(0, Math.ceil((store.db.exam.deadline - Date.now()) / 1000));
}

export function timeFmt(s) {
  return (
    String(Math.floor(s / 60)).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
}

export function submitSection(auto = false) {
  let e = store.db.exam;
  if (e?.status !== "active") return;
  let n = e.sections[e.section].questions.length,
    blanks = n - Object.keys(e.answers[e.section]).length;
  if (
    !auto &&
    !confirm(
      "Submit this section? " +
        blanks +
        " unanswered question(s). You cannot change submitted answers.",
    )
  )
    return;
  if (e.section < e.sections.length - 1) {
    e.section++;
    e.index = 0;
    e.status = "between";
    e.deadline = null;
    save();
    if (ui.view === "exam") render();
    toast(
      auto
        ? "Time expired. Continue to the next section."
        : "Section submitted.",
    );
  } else finishExam();
}

export function nextExamSection() {
  let e = store.db.exam;
  if (e?.status !== "between") return;
  e.status = "active";
  e.deadline = Date.now() + e.sections[e.section].duration * 1000;
  save();
  render();
}

export function finishExam() {
  let e = store.db.exam;
  if (!e || e.status === "results") return;
  let results = e.sections.map((s, i) => ({
    title: s.title,
    total: s.questions.length,
    correct: s.questions.filter((q, j) => e.answers[i][j] === q.answer).length,
    answered: Object.keys(e.answers[i]).length,
  }));
  let correct = results.reduce((a, r) => a + r.correct, 0),
    total = results.reduce((a, r) => a + r.total, 0);
  e.status = "results";
  e.results = results;
  e.correct = correct;
  e.total = total;
  e.finished = Date.now();
  if (!store.db.mocks.some((x) => x.id === e.id)) {
    store.db.mocks.push(structuredClone(e));
    e.sections.forEach((s, i) =>
      s.questions.forEach((q, j) => {
        if (e.answers[i][j] !== undefined)
          store.db.attempts.push({
            id: q.id,
            subject: q.subject,
            topic: q.topic,
            correct: e.answers[i][j] === q.answer,
            date: new Date().toISOString(),
            source: "mock",
            seconds: null,
          });
      }),
    );
  }
  save();
  if (ui.view === "exam") render();
  toast("Exam submitted.");
}

export function checkExpiry() {
  if (store.db.exam?.status === "active" && remaining() === 0)
    submitSection(true);
}

export function showPastExam(id) {
  let e = store.db.mocks.find((x) => x.id === id);
  if (e) {
    if (["active", "between"].includes(store.db.exam?.status))
      return toast("Finish your current exam first.");
    store.db.exam = structuredClone(e);
    save();
    openExam();
  }
}

export function ExamPage() {
  let e = store.db.exam;
  if (!e) return MockTests();
  if (e.status === "between")
    return (
      <>
        <div className={"wrap"}>
          {header(
            "Section complete",
            "Ready for the next section?",
            "The completed section is locked.",
          )}
          <div className={"card"} style={{ maxWidth: "720px" }}>
            <div className={"iconbox blue"}>{icon("check", 25)}</div>
            <h2 style={{ margin: "15px 0" }}>
              {safe(e.sections[e.section].title)}
            </h2>
            <p className={"muted"}>
              {e.sections[e.section].questions.length}
              {" questions · "}
              {e.sections[e.section].duration / 60}
              {" minutes"}
            </p>
            <div className={"line"}></div>
            {btn(
              <>
                {"Start next section "}
                {icon("arrow", 15)}
              </>,
              (event: any) => {
                nextExamSection();
              },
              "primary",
              {},
            )}
          </div>
        </div>
      </>
    );
  if (e.status === "results") return ExamResults(e);
  let s = e.sections[e.section],
    q = s.questions[e.index],
    a = e.answers[e.section],
    flags = e.flags[e.section];
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Timed exam · section " +
            (e.section + 1) +
            " of " +
            e.sections.length,
          safe(s.title),
          safe(e.title),
          <>
            <div className={"row wraprow"}>
              <span
                className={"timer" + (remaining() < 300 ? " urgent" : "")}
                id={"examTimer"}
              >
                {timeFmt(remaining())}
              </span>
              {btn(
                "Submit section",
                (event: any) => {
                  submitSection();
                },
                "outline",
                {},
              )}
            </div>
          </>,
        )}
        <div className={"main-split"}>
          <div className={"card"}>
            <div className={"row between wraprow"}>
              <span className={"tag"}>
                {"Question "}
                {e.index + 1}
                {" of "}
                {s.questions.length}
              </span>
              {btn(
                <>
                  {icon("flag", 15)}{" "}
                  {flags.includes(e.index) ? "Marked" : "Mark for review"}
                </>,
                (event: any) => {
                  examFlag();
                },
                "outline smallbtn",
                {},
              )}
            </div>
            <div className={"question"}>{safe(q.prompt)}</div>
            <div className={"answers"}>
              {keyed(
                q.options.map((o, i) => (
                  <>
                    <button
                      className={
                        "answer " + (a[e.index] === i ? "selected" : "")
                      }
                      onClick={(event: any) => {
                        examSelection(i);
                      }}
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
            <div className={"line"}></div>
            <div className={"row between wraprow"}>
              {btn(
                "Previous",
                (event: any) => {
                  examJump(e.index - 1);
                },
                "outline",
                e.index ? {} : { disabled: true },
              )}
              <button
                className={"textbtn"}
                onClick={(event: any) => {
                  examClear();
                }}
              >
                {"Clear answer"}
              </button>
              {btn(
                e.index === s.questions.length - 1 ? (
                  "Submit section"
                ) : (
                  <>
                    {"Next "}
                    {icon("arrow", 13)}
                  </>
                ),
                e.index === s.questions.length - 1
                  ? (event: any) => {
                      submitSection();
                    }
                  : (event: any) => {
                      examJump(e.index + 1);
                    },
                "primary",
                {},
              )}
            </div>
          </div>
          <div className={"stack"}>
            <div className={"card"}>
              <div className={"row between"}>
                <h3>{"Question navigator"}</h3>
                {tag(Object.keys(a).length + " / " + s.questions.length)}
              </div>
              <div style={{ margin: "14px 0" }}>
                {bar(pct(Object.keys(a).length, s.questions.length))}
              </div>
              <div className={"palette"}>
                {keyed(
                  s.questions.map((q, i) => (
                    <>
                      <button
                        className={
                          "qnum " +
                          (e.index === i
                            ? "current"
                            : a[i] === undefined
                              ? ""
                              : "answered") +
                          " " +
                          (flags.includes(i) ? "flagged" : "")
                        }
                        onClick={(event: any) => {
                          examJump(i);
                        }}
                      >
                        {i + 1}
                      </button>
                    </>
                  )),
                )}
              </div>
              <div className={"chips"} style={{ marginTop: "19px" }}>
                {tag("Answered", "blue")}
                {tag("Flagged", "warn")}
                {tag("Unanswered")}
              </div>
              <div className={"line"}></div>
              <p className={"small muted"}>
                {
                  "Your answers are saved locally. Reloading the page does not reset the timer."
                }
              </p>
            </div>
            <div className={"notice"}>
              {
                "No feedback or answer keys are shown until the exam is complete. This is a local simulation, not a secure production exam."
              }
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function setReviewFilter(v) {
  ui.reviewFilter = v;
  render();
}

export function ExamResults(e) {
  let details = e.sections
    .flatMap((s, i) =>
      s.questions.map((q, j) => ({
        q,
        choice: e.answers[i][j],
        section: s.title,
      })),
    )
    .filter(
      (x) =>
        ui.reviewFilter === "all" ||
        (ui.reviewFilter === "wrong" &&
          x.choice !== undefined &&
          x.choice !== x.q.answer) ||
        (ui.reviewFilter === "blank" && x.choice === undefined) ||
        (ui.reviewFilter === "correct" && x.choice === x.q.answer),
    );
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Mock exam complete",
          "Your results",
          safe(e.title),
          btn(
            "Back to Mock Tests",
            (event: any) => {
              go("mocks");
            },
            "outline",
            {},
          ),
        )}
        <div className={"main-split"}>
          <div className={"card"}>
            <div className={"label"}>{"Raw result"}</div>
            <div className={"metric"} style={{ fontSize: "65px" }}>
              {e.correct}{" "}
              <small>
                {"/ "}
                {e.total}
              </small>
            </div>
            {bar(pct(e.correct, e.total), true)}
            <p className={"small muted"} style={{ marginTop: "15px" }}>
              {"This is a raw score, not the official NUET scaled result."}
            </p>
          </div>
          <div className={"card"}>
            {keyed(
              e.results.map((r) => (
                <>
                  <div style={{ marginBottom: "18px" }}>
                    <div className={"row between"}>
                      <h3>{safe(r.title)}</h3>
                      <b>
                        {r.correct}
                        {" / "}
                        {r.total}
                      </b>
                    </div>
                    <div style={{ margin: "10px 0" }}>
                      {bar(pct(r.correct, r.total), true)}
                    </div>
                    <p className={"small muted"}>
                      {r.correct}
                      {" correct · "}
                      {r.answered - r.correct}
                      {" incorrect · "}
                      {r.total - r.answered}
                      {" blank"}
                    </p>
                  </div>
                </>
              )),
            )}
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <h2>{"Review answers"}</h2>
          </div>
          <div className={"chips"} style={{ marginBottom: "14px" }}>
            {keyed(
              [
                ["all", "All"],
                ["wrong", "Incorrect"],
                ["blank", "Unanswered"],
                ["correct", "Correct"],
              ].map(([v, l]) => (
                <>
                  <button
                    className={
                      "chip " + (ui.reviewFilter === v ? "active" : "")
                    }
                    onClick={(event: any) => {
                      setReviewFilter(v);
                    }}
                  >
                    {l}
                  </button>
                </>
              )),
            )}
          </div>
          <div className={"stack"}>
            {details.length ? (
              keyed(
                details.map((x, i) => (
                  <>
                    <div className={"card"}>
                      <div className={"row between wraprow"}>
                        {tag(x.section)}
                        {tag(
                          x.choice === undefined
                            ? "Unanswered"
                            : x.choice === x.q.answer
                              ? "Correct"
                              : "Incorrect",
                          x.choice === x.q.answer
                            ? "good"
                            : x.choice === undefined
                              ? ""
                              : "bad",
                        )}
                      </div>
                      <h3 style={{ margin: "14px 0" }}>{safe(x.q.prompt)}</h3>
                      <p className={"small muted"}>
                        {"Your answer: "}
                        {x.choice === undefined
                          ? "—"
                          : safe(x.q.options[x.choice])}
                      </p>
                      <p className={"small green"}>
                        <b>
                          {"Correct: "}
                          {safe(x.q.options[x.q.answer])}
                        </b>
                      </p>
                      <details style={{ marginTop: "13px" }}>
                        <summary
                          style={{
                            cursor: "pointer",
                            fontWeight: "650",
                            fontSize: "13px",
                          }}
                        >
                          {"Explanation"}
                        </summary>
                        <p style={{ marginTop: "9px" }}>
                          {safe(x.q.explanation)}
                        </p>
                      </details>
                    </div>
                  </>
                )),
              )
            ) : (
              <>
                <div className={"card empty"}>
                  {"No questions in this category."}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
