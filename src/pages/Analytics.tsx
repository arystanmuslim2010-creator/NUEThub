import { subjects, short, topicLists } from "../data/demo";
import {
  status,
  unique,
  firstAttempts,
  accuracy,
  rate,
  pct,
  bestMock,
} from "../domain/selectors";
import { go } from "../app/navigation";
import { showPastExam } from "../features/mocks";
import {
  safe,
  keyed,
  tag,
  btn,
  bar,
  metric,
  header,
  subjectIcon,
} from "../components/ui";
import { store, ui } from "../app/store";

export function Analytics() {
  let a = rate(),
    aa = firstAttempts();
  let d = Array.from({ length: 7 }, (_, i) => {
    let t = new Date();
    t.setDate(t.getDate() - 6 + i);
    let key = t.toISOString().slice(0, 10);
    return {
      label: t.toLocaleDateString("en-US", { weekday: "short" }),
      n: store.db.attempts.filter((x) => x.date.slice(0, 10) === key).length,
    };
  });
  let mx = Math.max(1, ...d.map((x) => x.n));
  let best = bestMock(),
    timed = aa.filter((x) => Number.isFinite(x.seconds)),
    sec = timed.length
      ? Math.round(timed.reduce((n, x) => n + x.seconds, 0) / timed.length)
      : null;
  let topics = subjects
    .flatMap((s, i) =>
      topicLists[i].map((t) => {
        let l = aa.filter((x) => x.subject === i && x.topic === t);
        return { s: i, t, n: l.length, r: accuracy(l) };
      }),
    )
    .filter((x) => x.n)
    .sort((a, b) => a.r - b.r);
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Performance insights",
          "Analytics",
          "Understand what you know, where you lose points, and what to practice next.",
        )}
        <div className={"grid4"}>
          {metric(
            "First-attempt accuracy",
            a === null ? "—" : a + "%",
            "Excludes repeat attempts",
          )}
          {metric("Unique questions", unique(), "All practice sources")}
          {metric(
            "Average practice time",
            sec === null ? "—" : sec + "s",
            "Per checked first answer",
          )}
          {metric("Mock exams", store.db.mocks.length, "Completed simulations")}
        </div>
        <div className={"section"}>
          <div className={"main-split"}>
            <div className={"card"}>
              <div className={"row between"}>
                <h3>{"Weekly activity"}</h3>
                {tag("Last 7 days")}
              </div>
              <div className={"chart"}>
                {keyed(
                  d.map((x) => (
                    <>
                      <div className={"baritem"}>
                        <span>{x.n}</span>
                        <div
                          style={{ height: Math.max(2, (x.n / mx) * 75) + "%" }}
                        ></div>
                        <span>{x.label}</span>
                      </div>
                    </>
                  )),
                )}
              </div>
            </div>
            <div className={"card"}>
              <h3>{"By subject"}</h3>
              {keyed(
                subjects.map((s, i) => {
                  let l = aa.filter((x) => x.subject === i),
                    r = accuracy(l);
                  return (
                    <>
                      <div style={{ marginTop: "19px" }}>
                        <div className={"row between"}>
                          <span>{s}</span>
                          <b>{r === null ? "—" : r + "%"}</b>
                        </div>
                        <div style={{ marginTop: "7px" }}>
                          {bar(r || 0, r >= 75)}
                        </div>
                        <span className={"small muted"}>
                          {l.length}
                          {" questions"}
                        </span>
                      </div>
                    </>
                  );
                }),
              )}
            </div>
          </div>
        </div>
        <div className={"section"}>
          <div className={"main-split"}>
            <div className={"card"}>
              <h3>{"Topic performance"}</h3>
              {topics.length ? (
                keyed(
                  topics.map((x) => (
                    <>
                      <div style={{ marginTop: "16px" }}>
                        <div className={"row between"}>
                          <span>
                            {safe(x.t)}{" "}
                            <small className={"muted"}>{short[x.s]}</small>
                          </span>
                          <b>
                            {x.r}
                            {"%"}
                          </b>
                        </div>
                        <div style={{ margin: "7px 0" }}>
                          {bar(x.r, x.r >= 75)}
                        </div>
                        <span className={"small muted"}>
                          {x.n}
                          {" first attempts"}
                        </span>
                      </div>
                    </>
                  )),
                )
              ) : (
                <>
                  <div className={"empty"}>
                    {
                      "Complete questions to reveal your strengths and weaknesses."
                    }
                  </div>
                </>
              )}
            </div>
            <div className={"card"}>
              <h3>{"Next recommended focus"}</h3>
              <div className={"line"}></div>
              {topics.length ? (
                <>
                  <div className={"iconbox blue"}>
                    {subjectIcon(topics[0].s)}
                  </div>
                  <h2 style={{ margin: "16px 0 8px" }}>{safe(topics[0].t)}</h2>
                  <p className={"muted"}>
                    {topics[0].r}
                    {
                      "% first-attempt accuracy. Practice this topic to improve."
                    }
                  </p>
                  {btn(
                    "Practice this topic",
                    (event: any) => {
                      practiceWeak(topics[0].s, safe(topics[0].t));
                    },
                    "primary",
                    { style: { marginTop: "15px" } },
                  )}
                </>
              ) : (
                <>
                  <p className={"muted"}>
                    {
                      "There is not enough evidence yet. Start with your structured path."
                    }
                  </p>
                  {btn(
                    "Go to Practice Path",
                    (event: any) => {
                      go("path");
                    },
                    "primary",
                    { style: { marginTop: "15px" } },
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <h2>{"Mock history"}</h2>
          </div>
          <div className={"card tablewrap"}>
            {store.db.mocks.length ? (
              <>
                <table>
                  <thead>
                    <tr>
                      <th>{"Test"}</th>
                      <th>{"Raw result"}</th>
                      <th>{"Accuracy"}</th>
                      <th>{"Date"}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {keyed(
                      store.db.mocks
                        .slice()
                        .reverse()
                        .map((e) => (
                          <>
                            <tr>
                              <td>{safe(e.title)}</td>
                              <td>
                                {e.correct}
                                {" / "}
                                {e.total}
                              </td>
                              <td>
                                {pct(e.correct, e.total)}
                                {"%"}
                              </td>
                              <td>
                                {new Date(e.finished).toLocaleDateString()}
                              </td>
                              <td>
                                {btn(
                                  "Review",
                                  (event: any) => {
                                    showPastExam(e.id);
                                  },
                                  "outline smallbtn",
                                  {},
                                )}
                              </td>
                            </tr>
                          </>
                        )),
                    )}
                  </tbody>
                </table>
              </>
            ) : (
              <>
                <div className={"empty"}>{"No mock exam results yet."}</div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export function practiceWeak(s, t) {
  ui.bank = {
    subject: String(s),
    topic: t,
    difficulty: "all",
    status: "all",
    search: "",
  };
  go("bank");
}
