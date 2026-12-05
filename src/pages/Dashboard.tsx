import { useEffect, useState } from "react";
import { bar, btn, icon, subjectIcon, tag } from "../components/ui";
import { DiamondField } from "../landing/DiamondField";
import type { StudentDestination } from "../app/workspaceRoutes";
import { getDashboard, mockKindLabel } from "../services/supabase/progress";

type Destination = StudentDestination & { quick?: boolean };
type DashboardData = Awaited<ReturnType<typeof getDashboard>>;
const ratio = (n: number, total: number) => total ? Math.round(n * 100 / total) : null;
const raw = (correct: number, total: number) => <>{correct} <small>/ {total}</small></>;

export function Dashboard({ name, navigate }: { name: string; navigate: (next: Destination) => void }) {
  const [data, setData] = useState<DashboardData>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const operation = new AbortController();
    getDashboard(operation.signal).then((value) => { if (!operation.signal.aborted) setData(value); })
      .catch((cause) => { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : "Progress could not be loaded."); });
    return () => operation.abort();
  }, [reload]);
  return <DashboardView data={data} name={name} navigate={navigate} error={error}
    onRetry={() => { setError(""); setReload((value) => value + 1); }} />;
}

export function DashboardView({ data, name, navigate, error = "", onRetry }: {
  data: DashboardData | null; name: string; navigate: (next: Destination) => void; error?: string; onRetry?: () => void;
}) {
  const recommendation = data?.recommendation;
  const practicePage = ["fixed", "adaptive"].includes(data?.resume.practiceMode) ? "path" : "bank";
  const goPractice = () => navigate(data?.resume.practice ? { page: practicePage, id: data.resume.practice } :
    { page: "path", subject: recommendation?.subject });
  const best = data?.mocks.best.find((score) => score.kind === "full" && score.total === 60);
  const latest = data?.mocks.latest;
  const daily = data ? ratio(data.daily.completed, data.daily.goal) : null;

  return <div className="wrap study-desk">
    <div className="page-head">
      <h1>Dashboard</h1>
      {name && <p className="muted">Welcome, {name.split(/\s+/)[0]}</p>}
    </div>
    <section className="desk-lead" aria-labelledby="desk-heading">
      <div className="desk-art" aria-hidden="true"><DiamondField still /></div>
      <div className="desk-copy">
        <h2 id="desk-heading">{data?.resume.practice ? "Continue your practice" : recommendation?.title || "Start a practice session"}</h2>
        <p className="muted">{data?.resume.practice ? "Pick up where you left off." :
          "Work through your next milestone or choose a question from the bank."}</p>
        <div className="row wraprow">
          {btn(data?.resume.practice ? "Resume practice" : "Open Practice Path", goPractice, "primary")}
          {btn("Question Bank", () => navigate({ page: "bank" }), "outline")}
        </div>
      </div>
    </section>
    {error && <div className="section" role="alert">{error} {btn("Retry", onRetry, "outline")}</div>}
    {!error && !data && <p className="section" role="status">Loading your progress…</p>}
    {data && <>
      <dl className="desk-tray">
        <div><dt>Daily question goal</dt><dd>{raw(data.daily.completed, data.daily.goal)}</dd>
          {daily !== null && bar(daily, true)}</div>
        <div><dt>First-attempt accuracy</dt><dd>{data.firstAccuracy === null ? "—" : data.firstAccuracy + "%"}</dd>
          <p>{data.unique} questions attempted</p></div>
        <div><dt>Best full mock</dt><dd>{best ? raw(best.correct, best.total) : "—"}</dd>
          <p>{best ? "Raw score" : "No completed full mock"}</p></div>
      </dl>
      <div className="desk-bottom">
        <section>
          <h2>Next actions</h2>
          <div className="desk-list">
            {data.resume.mock && <button type="button" aria-label="Resume exam"
              onClick={() => navigate({ page: "mocks", id: data.resume.mock })}>
              {icon("clock")}<span><b>Resume exam</b><small>The timer continues while you’re away.</small></span></button>}
            <button type="button" aria-label={data.resume.vocab ? "Resume vocabulary" : "Start 5-minute session"}
              onClick={() => navigate({ page: "vocab", id: data.resume.vocab, quick: !data.resume.vocab })}>
              {icon("vocab")}<span><b>{data.resume.vocab ? "Resume vocabulary" : "Start 5-minute session"}</b>
                <small>{data.vocabulary.learned} known or learned · {data.vocabulary.due} due for review</small></span></button>
            <button type="button" onClick={() => navigate({ page: "mocks" })}>
              {icon("flag")}<span><b>Mock Tests</b><small>{latest
                ? mockKindLabel(latest.kind) + " · " + latest.correct + " / " + latest.total + " · " + (latest.retake ? "Retake" : "First attempt")
                : "No completed mocks yet."}</small></span></button>
            <button type="button" onClick={() => navigate({ page: "profile" })}>
              {icon("settings")}<span><b>{data.countdown == null ? "Set exam date" : "Update exam date"}</b>
                <small>{data.countdown != null ? data.countdown + " days until your exam" : "Add your exam date in Profile."}</small></span></button>
          </div>
          {data.targetTotal !== null && <p className="small muted">Raw target {data.targetCorrect} / {data.targetTotal}</p>}
        </section>
        <section>
          <div className="row between wraprow"><h2>Subject progress</h2>{tag(data.adaptive ? "Adaptive on" : "Fixed path")}</div>
          <p className="muted small">{data.stages.completed} of {data.stages.total} accessible stages complete</p>
          <div className="desk-list">
            {data.stages.subjects.map((subject, index) => {
              const stats = data.subjects.find((entry) => entry.id === subject.id);
              const accuracy = stats ? ratio(stats.correct, stats.evidence) : null;
              return <button key={subject.id} type="button" onClick={() => navigate({ page: "path", subject: subject.id })}>
                {subjectIcon(index)}<span><b>{subject.title}</b><small>{subject.completed} of {subject.total} stages
                  {stats ? " · " + stats.evidence + " first attempts" : ""}</small></span>
                <small>{accuracy === null ? "—" : accuracy + "%"}</small>
              </button>;
            })}
          </div>
          {btn("View analytics", () => navigate({ page: "analytics" }), "outline smallbtn")}
        </section>
      </div>
      <section className="section">
        <div className="row wraprow"><h2>Plan usage</h2>{tag(data.access.plan === "premium" ? "Premium" : "Free", "good")}</div>
        {data.access.features.filter((feature) => feature.limit !== null).map((feature) =>
          <p className="small muted" key={feature.code}>{({ bank: "Question Bank", fixed_path: "Fixed Path",
            adaptive_path: "Adaptive Path", mock: "Mock previews", vocab: "Vocabulary" })[feature.code] ?? feature.code}
            {" · "}{feature.used ?? 0} / {feature.limit} used</p>)}
      </section>
    </>}
  </div>;
}
