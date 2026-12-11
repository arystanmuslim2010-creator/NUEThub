import { useEffect, useState } from "react";
import { bar, btn, metric, tag } from "../components/ui";
import { DiamondField } from "../landing/DiamondField";
import { WorkshopIcon } from "../components/WorkshopIcon";
import { ApiError } from "../services/supabase/apiError";
import { getBankTaxonomy } from "../services/supabase/practice";
import { getAnalytics, mockKindLabel } from "../services/supabase/progress";

const ratio = (correct: number, evidence: number) => evidence ? Math.round(100 * correct / evidence) : null;

export function Analytics({ onMock, onPractice }: { onMock: (id: string) => void;
  onPractice: (subject: string, topic: string | null) => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAnalytics>>>(null);
  const [period, setPeriod] = useState(7);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [mode, setMode] = useState("");
  const [metricMode, setMetricMode] = useState<"accuracy" | "activity">("accuracy");
  const [taxonomy, setTaxonomy] = useState<Awaited<ReturnType<typeof getBankTaxonomy>>>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getAnalytics({ period, subject_ids: subject ? [subject] : undefined, topic_ids: topic ? [topic] : undefined,
      kind: mode || undefined }, controller.signal).then((response) => {
      if (!controller.signal.aborted) setData(response);
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.code === "PLAN_REQUIRED" && (period !== 7 || subject || topic || mode)) {
        setData(null); setPeriod(7); setSubject(""); setTopic(""); setMode("");
      } else {
        setError(cause instanceof Error ? cause.message : "Analytics could not be loaded.");
        setData(null);
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [period, subject, topic, mode, reload]);
  const advanced = data?.advanced === true;
  useEffect(() => {
    if (!advanced) return;
    const controller = new AbortController();
    getBankTaxonomy(controller.signal).then((value) => { if (!controller.signal.aborted) setTaxonomy(value); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Filters could not be loaded."); });
    return () => controller.abort();
  }, [advanced, reload]);

  const dates = data?.daily ?? [];
  const bucket = Math.max(1, Math.ceil(dates.length / 7));
  const chart = dates.filter((_, index) => index % bucket === 0).map((first, index) => {
    const days = dates.slice(index * bucket, (index + 1) * bucket);
    return { date: first.date, last: days[days.length - 1].date, n: days.reduce((sum, day) => sum + day.checked, 0),
      evidence: days.reduce((sum, day) => sum + (day.firstCount ?? 0), 0),
      correct: days.reduce((sum, day) => sum + (day.firstCorrect ?? 0), 0) };
  });
  const maximum = Math.max(1, ...chart.map((point) => point.n));
  const accuracyTrend = chart.map((point) => ratio(point.correct, point.evidence));
  const x = (index: number) => 45 + 620 * (index + .5) / chart.length;
  const y = (score: number) => 151 - score * 1.35;
  const trendPath = accuracyTrend.map((score, index) => score === null ? "" :
    (index > 0 && accuracyTrend[index - 1] !== null ? "L" : "M") + x(index) + " " + y(score)).join(" ");
  const focusTopic = data?.topics.filter((item) => item.evidence > 0)
    .sort((a, b) => a.correct / a.evidence - b.correct / b.evidence || b.evidence - a.evidence)[0];
  const focusSubject = data?.subjects.filter((item) => item.evidence > 0)
    .sort((a, b) => a.correct / a.evidence - b.correct / b.evidence || b.evidence - a.evidence)[0];
  const focus = focusTopic ?? focusSubject;
  const formatDay = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Date(date + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...options });

  return <div className="wrap accuracy-story">
    <div className="page-head"><h1>Analytics</h1></div>
    {error && <p role="alert">{error} {btn("Retry", () => setReload((n) => n + 1), "outline smallbtn")}</p>}
    {loading && <p role="status">Loading Analytics…</p>}
    {advanced && <div className="analytics-controls row wraprow">
      <div className="analytics-period" role="group" aria-label="Period">
        {[7, 30, 90].map((days) => <button key={days} type="button" aria-pressed={period === days}
          onClick={() => setPeriod(days)}>{days} days</button>)}
      </div>
      <div className="analytics-selects row wraprow">
      <label className="field">Subject<select value={subject} onChange={(event) => { setSubject(event.target.value); setTopic(""); }}>
        <option value="">All subjects</option>
        {taxonomy?.subjects.map((choice) => <option value={choice.id} key={choice.id}>{choice.title}</option>)}
      </select></label>
      <label className="field">Topic<select value={topic} onChange={(event) => setTopic(event.target.value)}>
        <option value="">All topics</option>
        {taxonomy?.topics.filter((choice) => !subject || choice.subjectId === subject).map((choice) =>
          <option value={choice.id} key={choice.id}>{choice.title}</option>)}
      </select></label>
      <label className="field">Practice mode<select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="">All practice</option><option value="bank">Question Bank</option><option value="generated">Generated practice</option>
        <option value="fixed">Fixed Path</option><option value="adaptive">Adaptive Path</option>
      </select></label>
      </div>
    </div>}
    {data && <>
      <div className="main-split accuracy-lead analytics-hero">
          <section className="accuracy-chart analytics-trend">
            <div className="analytics-art" aria-hidden="true"><DiamondField still /></div>
            <div className="analytics-trend-head">
              <h2>{metricMode === "accuracy" ? "First-attempt accuracy" : "Recorded practice activity"}</h2>
              <div className="analytics-chart-mode" role="group" aria-label="Trend metric">
                <button type="button" aria-pressed={metricMode === "accuracy"} onClick={() => setMetricMode("accuracy")}>Accuracy</button>
                <button type="button" aria-pressed={metricMode === "activity"} onClick={() => setMetricMode("activity")}>Activity</button>
              </div>
            </div>
            <div className="accuracy-value analytics-big">{metricMode === "activity" ? data.total :
              data.firstAccuracy === null ? "—" : <>{data.firstAccuracy}<small>%</small></>}</div>
            <p className="small muted">{metricMode === "activity" ? "Checked attempts" : data.firstCount + " first attempts"}</p>
            {metricMode === "activity" ? <div className="activity-count-trend">
              <div className="activity-count-axis" aria-hidden="true">
                {[...new Set([maximum, Math.floor(maximum / 2), 0])].map((mark) => <span key={mark}>{mark}</span>)}
              </div>
              <div className="chart analytics-activity-mode">
              {chart.map((day) => <div className="baritem" key={day.date} aria-label={day.date + ": " + day.n + " checked"}>
                <span>{day.n}</span><div style={{ height: Math.max(2, day.n / maximum * 75) + "%" }} />
                <span>{formatDay(day.date, { month: "short", day: "numeric" })}</span>
              </div>)}
            </div></div> : <>
            {!chart.some((point) => point.evidence > 0) ? <p className="empty">No first-attempt evidence in this period.</p> :
              <div className="accuracy-trend">
              <svg viewBox="0 0 680 170" aria-hidden="true">
                {[0, 25, 50, 75, 100].map((score) => <g key={score}>
                  <text x="1" y={y(score) + 4}>{score}%</text>
                  <line x1="42" x2="676" y1={y(score)} y2={y(score)} />
                </g>)}
                <path d={trendPath} />
                {accuracyTrend.map((score, index) => score === null ? null :
                  <circle key={chart[index].date} cx={x(index)} cy={y(score)} r="4">
                    <title>{chart[index].date} · {score}% ({chart[index].correct} / {chart[index].evidence})</title>
                  </circle>)}
              </svg>
              <ol className="accuracy-timeline">
                {chart.map((point) => {
                  const score = ratio(point.correct, point.evidence);
                  const range = formatDay(point.date, { month: "short", day: "numeric" }) +
                    (point.date === point.last ? "" : "–" + formatDay(point.last, { month: "short", day: "numeric" }));
                  return <li key={point.date} aria-label={range + ": " + (score === null ? "no first attempts" :
                    point.correct + " correct of " + point.evidence + " first attempts")}>
                    <b>{score === null ? "—" : score + "%"}</b>
                    <span title={range}><time dateTime={point.date}>{formatDay(point.date, { day: "numeric" })}</time>
                      <span className="accuracy-timeline-range">{range}</span></span>
                  </li>;
                })}
              </ol>
              </div>}
            <p className="analytics-caption">Correct answers out of first attempts, by {bucket === 1 ? "day" : "date group"}.</p>
            </>}
          </section>
        <aside className="analytics-focus">
          <span className="focus-diamond"><WorkshopIcon name="practice" /></span>
          <h2>Focus area</h2>
          {focus ? <><strong>{focus.title}</strong>
            <p>{ratio(focus.correct, focus.evidence)}% accuracy across {focus.evidence} first attempts.</p>
            {btn("Practise this " + (focusTopic?.id ? "topic" : "subject"), () =>
              onPractice(focusTopic?.subject ?? focusSubject.id, focusTopic?.id ?? null), "primary")}</> :
            <p>Complete some practice to see where to focus.</p>}
        </aside>
      </div>
      <div className="grid3 accuracy-figures">
        {metric("Unique questions", data.unique, data.total + " checked attempts")}
        {metric("Average active time", data.averageSeconds === null ? "—" : data.averageSeconds + "s", "Recorded active time per first check")}
        {metric("Mock exams", data.mocks.count, "Completed simulations · all time")}
      </div>
      <div className="section main-split">
        <div className="card">
          <h3>By subject</h3>
          {data.subjects.map((entry) => {
            const accuracy = ratio(entry.correct, entry.evidence);
            return <div key={entry.id} style={{ marginTop: 19 }}>
              <div className="row between"><span>{entry.title}</span><b>{accuracy === null ? "—" : accuracy + "%"}</b></div>
              {accuracy !== null && <div style={{ marginTop: 7 }}>{bar(accuracy, accuracy >= 75)}</div>}
              <span className="small muted">{entry.evidence} first attempts</span>
            </div>;
          })}
        </div>
      </div>
      <section className="section card">
        <div className="row between"><h3>{data.days === 7 ? "Weekly activity" : "Practice activity"}</h3>{tag("Last " + data.days + " days")}</div>
        <p className="small muted">Checked answers · {data.timezone}</p>
        <div className="chart">
          {chart.map((day) => <div className="baritem" key={day.date} aria-label={day.date + " to " + day.last + ": " + day.n + " checked"}>
            <span>{day.n}</span><div style={{ height: Math.max(2, day.n / maximum * 75) + "%" }} />
            <span>{formatDay(day.date, data.days === 7 ? { weekday: "short" } : { month: "short", day: "numeric" })}</span>
          </div>)}
        </div>
      </section>
      <div className="section main-split">
        <div className="card">
          <h3>Topic performance</h3>
          {!advanced && <p className="small muted">Detailed topic breakdown and filters are available on Premium.</p>}
          {advanced && !data.topics.length && <p className="small muted">No first attempts match these filters.</p>}
          {data.topics.map((entry) => {
            const accuracy = ratio(entry.correct, entry.evidence);
            return <div key={entry.subject + ":" + entry.id} style={{ marginTop: 16 }}>
              <div className="row between"><span>{entry.title}</span><b>{accuracy === null ? "—" : accuracy + "%"}</b></div>
              {accuracy !== null && <div style={{ margin: "7px 0" }}>{bar(accuracy, accuracy >= 75)}</div>}
              <span className="small muted">{entry.evidence} first attempts{entry.evidence < 5 ? " · small sample" : ""}</span>
              <div>{btn(entry.id ? "Practice this topic" : "Practice this subject",
                () => onPractice(entry.subject, entry.id), "outline smallbtn")}</div>
            </div>;
          })}
        </div>
        <div className="card">
          <h3>Vocabulary</h3>
          <div className="row between"><span>Mastered words</span><b>{data.vocabulary.mastered}</b></div>
          <div className="row between"><span>Known or learned</span><b>{data.vocabulary.learned}</b></div>
          <div className="row between"><span>Due for review</span><b>{data.vocabulary.due}</b></div>
          <div className="row between"><span>Review streak</span><b>{data.vocabulary.streak} days</b></div>
        </div>
      </div>
      <div className="section">
        <div className="sectionhead"><h2>Mock exam results</h2></div>
        <div className="main-split">
          <div className="card"><h3>Best raw scores by format</h3>
            {!data.mocks.best.length && <p className="muted">No completed mock exams yet.</p>}
            {data.mocks.best.map((score) => <div className="row between wraprow" key={score.id}>
              <span>{mockKindLabel(score.kind)} · {score.formatLabel}</span><b>{score.correct} / {score.total}</b>
            </div>)}
          </div>
          <div className="card tablewrap"><h3>Recent completed mocks</h3>
            {data.mocks.recent.length ? <table>
              <thead><tr><th>Mock</th><th>Raw score</th><th>Review</th></tr></thead>
              <tbody>{data.mocks.recent.map((score) => <tr key={score.id}>
                <td>{mockKindLabel(score.kind)}<br /><small>{score.preview ? "Preview · " : ""}{score.retake ? "Retake" : "First attempt"}</small></td>
                <td>{score.correct} / {score.total}</td>
                <td>{btn("Review", () => onMock(score.id), "outline smallbtn", { "aria-label": "Review " + mockKindLabel(score.kind) })}</td>
              </tr>)}</tbody>
            </table> : <p className="muted">Completed mocks will appear here.</p>}
          </div>
        </div>
      </div>
    </>}
  </div>;
}
