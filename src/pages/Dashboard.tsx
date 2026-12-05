import { useEffect, useState } from "react";
import { bar, btn, icon, metric, subjectIcon, tag } from "../components/ui";
import type { StudentDestination } from "../app/workspaceRoutes";
import { getDashboard, mockKindLabel } from "../services/supabase/progress";

type Destination = StudentDestination & { quick?: boolean };
const ratio = (n: number, total: number) => total ? Math.round(n * 100 / total) : null;
const raw = (correct: number, total: number) => <>{correct} <small>/ {total}</small></>;

export function Dashboard({ name, navigate }: { name: string; navigate: (next: Destination) => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getDashboard>>>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const operation = new AbortController();
    getDashboard(operation.signal).then((value) => { if (!operation.signal.aborted) setData(value); })
      .catch((cause) => { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : "Progress could not be loaded."); });
    return () => operation.abort();
  }, [reload]);

  const recommendation = data?.recommendation;
  const practicePage = ["fixed", "adaptive"].includes(data?.resume.practiceMode) ? "path" : "bank";
  const goPractice = () => navigate(data?.resume.practice ? { page: practicePage, id: data.resume.practice } :
    { page: "path", subject: recommendation?.subject });
  const best = data?.mocks.best.find((score) => score.kind === "full" && score.total === 60);
  const latest = data?.mocks.latest;
  const daily = data ? ratio(data.daily.completed, data.daily.goal) : null;

  return <>
    <div className="wrap study-desk">
      <div className="page-head">
        <h1>Dashboard</h1>
        {name && <p className="muted">Welcome, {name.split(/\s+/)[0]}</p>}
      </div>
      <div className="study-desk-lead">
        <section className="card study-desk-feature stack">
          <h2>{data?.resume.practice ? "Continue your practice" : "Start a practice session"}</h2>
          <p className="muted">{data?.resume.practice ? "Pick up where you left off." :
            "Work through your next milestone or choose a question from the bank."}</p>
          <div className="row wraprow">
            {btn(data?.resume.practice ? "Resume practice" : "Open Practice Path", goPractice, "primary")}
            {btn("Question Bank", () => navigate({ page: "bank" }), "outline")}
          </div>
        </section>
        <section className="card stack">
          <div>
            <h2>Daily question goal</h2>
            {data && <><div className="metric">{raw(data.daily.completed, data.daily.goal)}</div>
              {daily !== null && bar(daily, true)}</>}
          </div>
          <div>
            {data?.countdown !== undefined && data.countdown !== null &&
              <p className="muted">{data.countdown} days until your exam</p>}
            <button className="textbtn" onClick={() => navigate({ page: "profile" })}>
              {data?.countdown == null ? "Set exam date" : "Update exam date"}
            </button>
          </div>
        </section>
      </div>
      {error && <div className="card">
        <p role="alert">{error}</p>
        {btn("Retry", () => { setError(""); setReload((value) => value + 1); }, "outline")}
      </div>}
      {!error && !data && <p role="status">Loading your progress…</p>}
      {data && <>
        <div className="section grid4">
          {metric("Questions solved", data.unique, "Unique questions attempted")}
          {metric("First-attempt accuracy", data.firstAccuracy === null ? "—" : data.firstAccuracy + "%", "Across practice questions")}
          {metric("Best full mock", best ? raw(best.correct, best.total) : "—", "Raw score · NUET 60 questions")}
          {metric("Stages completed", raw(data.stages.completed, data.stages.total), "Accessible structured practice")}
        </div>
        {data.resume.mock && <div className="section card row between wraprow">
          <div><h3>Mock exam in progress</h3><p className="muted small">Time continues while you are away.</p></div>
          {btn("Resume exam", () => navigate({ page: "mocks", id: data.resume.mock }), "primary")}
        </div>}
        {data.resume.vocab && <div className="section card row between wraprow">
          <h3>Vocabulary session in progress</h3>
          {btn("Resume vocabulary", () => navigate({ page: "vocab", id: data.resume.vocab }), "primary")}
        </div>}
        <div className="section">
          <div className="sectionhead">
            <div><h2>Today’s practice</h2><p className="muted small">Your daily goal and next recommended steps.</p></div>
            {tag(data.adaptive ? "Adaptive on" : "Fixed path", data.adaptive ? "blue" : "")}
          </div>
          <div className="main-split">
            <div className="card">
              {data.stages.subjects.map((subject, index) => <div key={subject.id} className="row" style={{ margin: "15px 0" }}>
                <div className="iconbox">{subjectIcon(index)}</div>
                <div className="flex1"><h3>{subject.title}</h3><div className="muted small">{subject.completed} of {subject.total} stages</div></div>
                {btn(icon("arrow", 15), () => navigate({ page: "path", subject: subject.id }), "outline smallbtn",
                  { "aria-label": "Open " + subject.title })}
              </div>)}
              {recommendation && <div className="row wraprow">
                <span className="small muted">Recommended next</span>
                {btn(recommendation.title, () => navigate({ page: "path", subject: recommendation.subject }), "outline smallbtn")}
              </div>}
            </div>
            <div className="softcard">
              <h2 style={{ marginTop: 14, fontSize: 30 }}>One word at a time.</h2>
              <p className="muted" style={{ margin: "10px 0 22px" }}>Review high-value vocabulary and use it in exam-style contexts.</p>
              <div className="metric" style={{ marginTop: 0 }}>{data.vocabulary.learned} <small className="muted">known or learned</small></div>
              <p className="small muted">{data.vocabulary.due} due for review</p>
              {btn("Start 5-minute session", () => navigate({ page: "vocab", quick: true }), "outline")}
            </div>
          </div>
        </div>
        <div className="section">
          <div className="sectionhead"><h2>Find your weak spots</h2>
            <button className="textbtn" onClick={() => navigate({ page: "analytics" })}>View analytics</button>
          </div>
          <div className="grid3">
            {data.subjects.map((subject, index) => {
              const accuracy = ratio(subject.correct, subject.evidence);
              return <div className="card" key={subject.id}>
                <div className="row between"><h3>{subject.title}</h3>{subjectIcon(index)}</div>
                <div className="metric">{accuracy === null ? "—" : accuracy + "%"}</div>
                {accuracy !== null && bar(accuracy, accuracy >= 75)}
                <p className="small muted" style={{ marginTop: 9 }}>{subject.evidence} first attempts</p>
              </div>;
            })}
          </div>
        </div>
        <div className="section grid2">
          <div className="card">
            <h3>Mock progress</h3>
            {latest ? <p>{mockKindLabel(latest.kind)} · {latest.correct} / {latest.total} · {latest.retake ? "Retake" : "First attempt"}</p> :
              <p className="small muted">No completed mocks yet.</p>}
            {data.targetTotal !== null && <p className="small muted">Raw target {data.targetCorrect} / {data.targetTotal}</p>}
          </div>
          <div className="card">
            <h3>Plan usage</h3>{tag(data.access.plan === "premium" ? "Premium" : "Free", "good")}
            {data.access.features.filter((feature) => feature.limit !== null).map((feature) =>
              <p className="small muted" key={feature.code}>{({ bank: "Question Bank", fixed_path: "Fixed Path",
                adaptive_path: "Adaptive Path", mock: "Mock previews", vocab: "Vocabulary" })[feature.code] ?? feature.code}
                {" · "}{feature.used ?? 0} / {feature.limit} used</p>)}
          </div>
        </div>
      </>}
    </div>
  </>;
}
