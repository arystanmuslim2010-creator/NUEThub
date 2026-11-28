import { subjects, stages } from "../data/demo";
import {
  status,
  unique,
  firstAttempts,
  accuracy,
  rate,
  pct,
  fmt,
  dailyCount,
  daysUntil,
  bestMock,
  studentStageFilter,
} from "../domain/selectors";
import { go } from "../app/navigation";
import { selectPath } from "../features/path";
import { resumePractice } from "../features/practice";
import { openExam } from "../features/mocks";
import { startVocab } from "../features/vocabulary";
import {
  safe,
  keyed,
  tag,
  btn,
  bar,
  metric,
  icon,
  subjectIcon,
} from "../components/ui";
import { store } from "../app/store";

export function Dashboard() {
  const b = bestMock(),
    a = rate(),
    d = dailyCount(),
    goal = store.db.profile.goal;
  let pending = ["active", "between"].includes(store.db.exam?.status);
  return (
    <>
      <section className={"hero"}>
        <div className={"wrap"}>
          <div>
            <div className={"eyebrow"}>{"Your preparation, in focus"}</div>
            <h1>{"Prepare with purpose."}</h1>
            <p>
              {"Welcome, "}
              {safe(store.db.profile.name.split(" ")[0])}
              {
                ". Build confidence one question, one skill and one mock exam at a time."
              }
            </p>
            <div className={"row wraprow"} style={{ marginTop: "24px" }}>
              {btn(
                <>
                  {"Continue practice "}
                  {icon("arrow", 15)}
                </>,
                (event: any) => {
                  go("path");
                },
                "light",
                {},
              )}
              {btn(
                "Quick vocabulary",
                (event: any) => {
                  go("vocab");
                },
                "",
                {
                  style: {
                    background: "#314a39",
                    color: "#fff",
                    border: "1px solid #4a6250",
                  },
                },
              )}
            </div>
          </div>
          <div className={"hero-panel"}>
            <div className={"label"}>{"Exam countdown"}</div>
            <div className={"metric"}>{daysUntil()}</div>
            <p>
              {store.db.profile.date
                ? "Your selected examination date."
                : "Choose your exam date in Profile."}
            </p>
            <button
              className={"textbtn"}
              style={{ color: "#c6d8b2", marginTop: "12px" }}
              onClick={(event: any) => {
                go("profile");
              }}
            >
              {"Update exam date →"}
            </button>
          </div>
        </div>
      </section>
      <div className={"wrap"}>
        <div className={"section"}>
          <div className={"grid4"}>
            {metric(
              "Questions solved",
              fmt(unique()),
              "Unique questions attempted",
            )}
            {metric(
              "First-attempt accuracy",
              a === null ? "—" : a + "%",
              "Across answered questions",
            )}
            {metric(
              "Best mock result",
              b ? (
                <>
                  {b.correct}{" "}
                  <small>
                    {"/ "}
                    {b.total}
                  </small>
                </>
              ) : (
                "—"
              ),
              "Raw score, not official scale",
            )}
            {metric(
              "Stages completed",
              <>
                {store.db.done.length}{" "}
                <small>
                  {"/ "}
                  {studentStageFilter().length}
                </small>
              </>,
              "Structured practice",
            )}
          </div>
        </div>
        {pending ? (
          <>
            <div className={"section"}>
              <div className={"card row between"}>
                <div>
                  <h3>{"Mock exam in progress"}</h3>
                  <p className={"muted small"}>
                    {"Time continues while you are away."}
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
            </div>
          </>
        ) : (
          ""
        )}
        {store.db.pendingPractice ? (
          <>
            <div className={"section"}>
              <div className={"card row between wraprow"}>
                <div>
                  <h3>{"Unfinished practice"}</h3>
                  <p className={"small muted"}>
                    {safe(store.db.pendingPractice.title)}
                  </p>
                </div>
                {btn(
                  "Resume practice",
                  (event: any) => {
                    resumePractice();
                  },
                  "primary",
                  {},
                )}
              </div>
            </div>
          </>
        ) : (
          ""
        )}
        <div className={"section"}>
          <div className={"sectionhead"}>
            <div>
              <h2>{"Today’s practice"}</h2>
              <p className={"muted small"}>
                {"Your daily goal and next recommended steps."}
              </p>
            </div>
            {tag(
              store.db.adaptive ? "Adaptive on" : "Fixed path",
              store.db.adaptive ? "blue" : "",
            )}
          </div>
          <div className={"main-split"}>
            <div className={"card"}>
              <div className={"row between"}>
                <div>
                  <div className={"label"}>{"Daily question goal"}</div>
                  <div className={"metric"} style={{ margin: "10px 0 12px" }}>
                    {d}{" "}
                    <small>
                      {"/ "}
                      {goal}
                    </small>
                  </div>
                </div>
                {tag(pct(d, goal) + "% complete", "good")}
              </div>
              {bar(pct(d, goal), true)}
              <div className={"line"}></div>
              {keyed(
                subjects.map((s, i) => {
                  let n = studentStageFilter().filter((x) => x.subject === i),
                    p = n.filter((x) => store.db.done.includes(x.id)).length;
                  return (
                    <>
                      <div className={"row"} style={{ margin: "15px 0" }}>
                        <div className={"iconbox"}>{subjectIcon(i)}</div>
                        <div className={"flex1"}>
                          <h3>{s}</h3>
                          <div className={"muted small"}>
                            {p}
                            {" of "}
                            {n.length}
                            {" stages"}
                          </div>
                        </div>
                        {btn(
                          icon("arrow", 15),
                          (event: any) => {
                            selectPath(i);
                          },
                          "outline smallbtn",
                          { "aria-label": "Start " + s },
                        )}
                      </div>
                    </>
                  );
                }),
              )}
            </div>
            <div className={"darkcard"}>
              <div className={"eyebrow"} style={{ color: "#c3d1bf" }}>
                {"5-minute reset"}
              </div>
              <h2 style={{ marginTop: "14px", fontSize: "30px" }}>
                {"One word at a time."}
              </h2>
              <p className={"muted"} style={{ margin: "10px 0 22px" }}>
                {
                  "Review high-value vocabulary and use it in exam-style contexts."
                }
              </p>
              <div className={"metric"} style={{ marginTop: "0" }}>
                {
                  Object.values(store.db.words).filter(
                    (x) => x.context && x.known,
                  ).length
                }{" "}
                <small style={{ color: "#b8c9b2" }}>{"mastered"}</small>
              </div>
              {btn(
                <>
                  {"Start quick session "}
                  {icon("arrow", 15)}
                </>,
                (event: any) => {
                  startVocab("mixed", 5);
                },
                "light",
                {},
              )}
            </div>
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <h2>{"Find your weak spots"}</h2>
            <button
              className={"textbtn"}
              onClick={(event: any) => {
                go("analytics");
              }}
            >
              {"View analytics →"}
            </button>
          </div>
          <div className={"grid3"}>
            {keyed(
              subjects.map((s, i) => {
                let at = firstAttempts().filter((x) => x.subject === i),
                  r = accuracy(at);
                return (
                  <>
                    <div className={"card"}>
                      <div className={"row between"}>
                        <h3>{s}</h3>
                        {subjectIcon(i)}
                      </div>
                      <div className={"metric"}>
                        {r === null ? "—" : r + "%"}
                      </div>
                      {bar(r || 0, r >= 75)}
                      <p className={"small muted"} style={{ marginTop: "9px" }}>
                        {at.length}
                        {" first attempts"}
                      </p>
                    </div>
                  </>
                );
              }),
            )}
          </div>
        </div>
      </div>
    </>
  );
}
