import { subjects, topicLists, stages } from "../data/demo";
import {
  allBank,
  allStages,
  status,
  firstAttempts,
  accuracy,
  rate,
  pct,
  studentStageFilter,
} from "../domain/selectors";
import { go } from "../app/navigation";
import { startPractice } from "./practice";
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
import { store, ui, save, render, toast } from "../app/store";

export function selectPath(i) {
  ui.pathSubject = i;
  store.db.subject = i;
  save();
  go("path");
}

export function setAdaptive() {
  store.db.adaptive = !store.db.adaptive;
  save();
  render();
  toast(
    store.db.adaptive
      ? "Adaptive practice is enabled. Fixed progress is preserved."
      : "Fixed route restored. Your progress is preserved.",
  );
}

export function pathRecommendation(s) {
  let topics = topicLists[s].map((t) => {
    let a = firstAttempts().filter((x) => x.subject === s && x.topic === t);
    return { t, n: a.length, rate: accuracy(a) };
  });
  topics.sort(
    (a, b) =>
      (a.rate === null ? 55 : a.rate) - (b.rate === null ? 55 : b.rate) ||
      a.n - b.n,
  );
  return topics[0];
}

export function adaptiveQs(s) {
  let rec = pathRecommendation(s);
  let pool = allBank().filter((q) => q.published && q.subject === s);
  let prioritized = pool.filter((q) => q.topic === rec.t);
  let sorted = [...prioritized, ...pool.filter((q) => q.topic !== rec.t)].sort(
    (a, b) => {
      const w = (q) =>
        (q.topic === rec.t ? 10 : 0) +
        (status(q.id) === "bad" || status(q.id) === "mixed"
          ? 5
          : status(q.id) === "unsolved"
            ? 3
            : 0);
      return w(b) - w(a);
    },
  );
  return sorted.slice(0, Math.min(6, sorted.length));
}

export function PracticePath() {
  const ss = studentStageFilter().filter((x) => x.subject === ui.pathSubject),
    first = ss.find((s) => !store.db.done.includes(s.id)),
    rec = pathRecommendation(ui.pathSubject);
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Daily preparation",
          "Practice Path",
          "Build skills progressively. Turn on Adaptive Path to focus on gaps.",
          <>
            <button
              className={"switch"}
              role={"switch"}
              aria-checked={store.db.adaptive}
              onClick={(event: any) => {
                setAdaptive();
              }}
            >
              <span className={"switchTrack"}></span>
              {"Adaptive Path"}
            </button>
          </>,
        )}
        <div className={"tabs"}>
          {keyed(
            subjects.map((s, i) => (
              <>
                <button
                  className={i === ui.pathSubject ? "active" : ""}
                  onClick={(event: any) => {
                    setPathSubject(i);
                  }}
                >
                  {s}
                </button>
              </>
            )),
          )}
        </div>
        <div className={"section"}>
          <div className={"main-split"}>
            <div className={"card"}>
              <div className={"row between"}>
                <div>
                  <div className={"eyebrow"}>
                    {store.db.adaptive ? "ADAPTIVE ROUTE" : "FIXED ROUTE"}
                  </div>
                  <h2 style={{ margin: "9px 0" }}>
                    {store.db.adaptive
                      ? "Recommended for you"
                      : "Your structured path"}
                  </h2>
                </div>
                {tag(
                  store.db.adaptive ? "Personalized" : "Sequenced",
                  store.db.adaptive ? "blue" : "",
                )}
              </div>
              {store.db.adaptive ? (
                <>
                  <div className={"softcard"} style={{ margin: "14px 0" }}>
                    <div className={"row between"}>
                      <div>
                        <h3>{safe(rec.t)}</h3>
                        <p className={"muted small"}>
                          {rec.n
                            ? "First-attempt accuracy: " + rec.rate + "%"
                            : "Not enough evidence yet — start here."}
                        </p>
                      </div>
                      {tag("6 questions", "blue")}
                    </div>
                    <p className={"small muted"} style={{ margin: "14px 0" }}>
                      {
                        "Prioritizes weak or untested concepts and questions you previously missed."
                      }
                    </p>
                    {btn(
                      <>
                        {"Start adaptive session "}
                        {icon("arrow", 15)}
                      </>,
                      (event: any) => {
                        startAdaptive();
                      },
                      "primary",
                      {},
                    )}
                  </div>
                  <div className={"notice"}>
                    {
                      "Your completed fixed stages are untouched. You can switch back at any time."
                    }
                  </div>
                  <div className={"line"}></div>
                  <h3>{"Structured milestones"}</h3>
                </>
              ) : (
                <>
                  <p className={"muted small"} style={{ margin: "8px 0 15px" }}>
                    {
                      "Finish each milestone to unlock the next one. Completed stages can be revisited."
                    }
                  </p>
                </>
              )}
              <div style={{ marginTop: "17px" }}>
                {keyed(
                  ss.map((s, i) => {
                    let done = store.db.done.includes(s.id),
                      ready = first?.id === s.id;
                    return (
                      <>
                        <div className={"stage"}>
                          <div
                            className={
                              "stage-icon " +
                              (done ? "done" : ready ? "ready" : "")
                            }
                          >
                            {done
                              ? icon("check", 20)
                              : ready
                                ? String(i + 1)
                                : icon("lock", 16)}
                          </div>
                          <div className={"flex1"}>
                            <h3>{safe(s.title)}</h3>
                            <div className={"small muted"}>
                              {safe(s.desc)}
                              {" · "}
                              {s.questions.length}
                              {" questions"}
                            </div>
                          </div>
                          {done || ready ? (
                            btn(
                              done ? "Review" : "Start",
                              (event: any) => {
                                startStage(s.id);
                              },
                              done ? "outline smallbtn" : "primary smallbtn",
                              {},
                            )
                          ) : (
                            <>
                              <span className={"small muted"}>{"Locked"}</span>
                            </>
                          )}
                        </div>
                      </>
                    );
                  }),
                )}
              </div>
            </div>
            <div className={"stack"}>
              <div className={"card"}>
                <div className={"label"}>{"Structured milestones"}</div>
                <div className={"metric"}>
                  {ss.filter((s) => store.db.done.includes(s.id)).length}{" "}
                  <small>
                    {"/ "}
                    {ss.length}
                  </small>
                </div>
                {bar(
                  pct(
                    ss.filter((s) => store.db.done.includes(s.id)).length,
                    ss.length,
                  ),
                  true,
                )}
                <p className={"small muted"} style={{ marginTop: "15px" }}>
                  {"Reach 75% to complete each stage. Retries are available."}
                </p>
              </div>
              <div className={"card"}>
                <h3>{"How the two modes work"}</h3>
                <div className={"line"}></div>
                <div className={"row"}>
                  <div className={"iconbox"}>{icon("book")}</div>
                  <div>
                    <b>{"Fixed"}</b>
                    <p className={"small muted"}>
                      {"Administrator-authored stages in a preset order."}
                    </p>
                  </div>
                </div>
                <div className={"line"}></div>
                <div className={"row"}>
                  <div className={"iconbox blue"}>{icon("target")}</div>
                  <div>
                    <b>{"Adaptive"}</b>
                    <p className={"small muted"}>
                      {
                        "A targeted selection from the question bank based on your first attempts."
                      }
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function setPathSubject(i) {
  ui.pathSubject = i;
  store.db.subject = i;
  save();
  render();
}

export function startAdaptive() {
  let q = adaptiveQs(ui.pathSubject);
  if (!q.length) return toast("No published questions for this subject.");
  startPractice(
    q,
    "Adaptive · " + subjects[ui.pathSubject],
    "path",
    "adaptive",
  );
}

export function startStage(id) {
  let s = allStages().find((x) => x.id === id);
  if (!s) return;
  let ss = studentStageFilter().filter((x) => x.subject === s.subject),
    next = ss.find((x) => !store.db.done.includes(x.id));
  if (!store.db.done.includes(id) && next?.id !== id)
    return toast("Complete the previous stage first.");
  startPractice(s.questions, s.title, "path", "stage", id);
}
