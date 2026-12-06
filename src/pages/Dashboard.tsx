import { useEffect, useState } from "react";
import { btn, subjectIcon, tag } from "../components/ui";
import { WorkshopIcon } from "../components/WorkshopIcon";
import { DiamondField } from "../landing/DiamondField";
import type { StudentDestination } from "../app/workspaceRoutes";
import { getAnalytics, getDashboard, mockKindLabel } from "../services/supabase/progress";
import { resumePracticeSession, type PracticeSession } from "../services/supabase/practice";
import "./study-desk.css";

type Destination = StudentDestination & { quick?: boolean };
type DashboardData = Awaited<ReturnType<typeof getDashboard>>;
type Topic = Awaited<ReturnType<typeof getAnalytics>>["topics"][number];
const ratio = (n: number, total: number) => total ? Math.round(n * 100 / total) : null;
const raw = (correct: number, total: number) => <>{correct}<span>/{total}</span></>;
const subjectLabels = { math: "Mathematics", ct: "Critical Thinking", ps: "Problem Solving" };

function AccuracyLine({ value, label }: { value: number; label: string }) {
  return <div className="accuracy-line" role="progressbar" aria-label={label} aria-valuenow={value}
    aria-valuemin={0} aria-valuemax={100}><i style={{ width: value + "%" }} /></div>;
}

export function Dashboard({ name, navigate }: { name: string; navigate: (next: Destination) => void }) {
  const [data, setData] = useState<DashboardData>(null);
  const [session, setSession] = useState<PracticeSession>(null);
  const [focus, setFocus] = useState<Topic>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const operation = new AbortController();
    getDashboard(operation.signal).then((value) => {
      if (operation.signal.aborted) return;
      setData(value);
      if (value.resume.practice) void resumePracticeSession(value.resume.practice, operation.signal).then((active) => {
        if (!operation.signal.aborted && active?.status === "open") setSession(active);
      }).catch(() => { /* The existing resume action remains available. */ });
      if (value.unique && value.access.plan === "premium") void getAnalytics({ period: 7 }, operation.signal).then((analytics) => {
        if (!operation.signal.aborted) setFocus(analytics.topics.filter((topic) => topic.evidence > 0)
          .sort((a, b) => a.correct / a.evidence - b.correct / b.evidence || b.evidence - a.evidence)[0] ?? null);
      }).catch(() => { /* Subject evidence remains available from the dashboard response. */ });
    })
      .catch((cause) => { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : "Progress could not be loaded."); });
    return () => operation.abort();
  }, [reload]);
  return <DashboardView data={data} name={name} navigate={navigate} error={error} session={session} focus={focus}
    onRetry={() => { setError(""); setReload((value) => value + 1); }} />;
}

export function DashboardView({ data, name, navigate, error = "", onRetry, session, focus }: {
  data: DashboardData | null; name: string; navigate: (next: Destination) => void; error?: string; onRetry?: () => void;
  session?: PracticeSession; focus?: Topic;
}) {
  const recommendation = data?.recommendation;
  const practicePage = ["fixed", "adaptive"].includes(data?.resume.practiceMode) ? "path" : "bank";
  const goPractice = () => navigate(data?.resume.practice ? { page: practicePage, id: data.resume.practice } :
    { page: "path", subject: recommendation?.subject });
  const best = data?.mocks.best.find((score) => score.kind === "full" && score.total === 60);
  const latest = data?.mocks.latest;
  const active = session?.id === data?.resume.practice ? session : null;
  const subject = active?.items[active.position]?.question?.subject;
  const subjectTitle = subject ? subjectLabels[subject] : data?.subjects.find((entry) => entry.id === recommendation?.subject)?.title;
  const title = active?.stageTitle ?? (data?.resume.practice
    ? ({ fixed: "Continue your stage", adaptive: "Adaptive practice", generated: "Generated practice", bank: "Question Bank" })[data.resume.practiceMode]
    : recommendation?.title) ?? "Start a practice session";
  const themeBreak = title.includes(" & ") ? title.indexOf(" & ") + 2 : title.lastIndexOf(" ");
  const checked = active?.items.filter((item) => item.feedback != null).length;
  const allChecked = active && checked === active.items.length;
  const goal = data ? Math.min(20, data.daily.goal) : 0;
  const filled = goal ? Math.min(goal, Math.floor(data.daily.completed * goal / data.daily.goal)) : 0;
  const weakSubject = data?.subjects.filter((entry) => entry.evidence > 0)
    .sort((a, b) => a.correct / a.evidence - b.correct / b.evidence || b.evidence - a.evidence)[0];
  const weak = focus ?? weakSubject;
  const weakAccuracy = weak && ratio(weak.correct, weak.evidence);

  return <div className="wrap study-desk">
    <div className="page-head">
      <h1>Dashboard</h1>
      {name && <p className="desk-greeting">Welcome, {name.split(/\s+/)[0]}</p>}
    </div>
    <section className="desk-lead" aria-labelledby="desk-heading">
      <div className="desk-copy">
        <h2 className="hero-heading" id="desk-heading">{themeBreak > 0 ? <>
          {title.slice(0, themeBreak)}<br /><span>{title.slice(themeBreak + 1)}</span>
        </> : title}</h2>
        <p>{[data?.resume.practice ? "Continue practice" : recommendation ? "Next milestone" : "Choose a subject to begin",
          subjectTitle].filter(Boolean).join(" · ")}</p>
        {active && <div className="resume-step">
          <span>{checked} of {active.items.length} questions checked</span>
          <AccuracyLine value={ratio(checked, active.items.length) ?? 0} label="Questions checked in current session" />
        </div>}
        <button className="primary" onClick={goPractice}>{allChecked ? "Finish practice" : data?.resume.practice ? "Resume practice" : "Open Practice Path"} <span aria-hidden="true">↗</span></button>
      </div>
      <div className="desk-art" aria-hidden="true"><DiamondField still /></div>
      {active && <div className="desk-annotation">{allChecked ? "All questions checked" : (active.items.length - checked) + " questions left"} <span aria-hidden="true">◆</span></div>}
    </section>
    {error && <div className="section" role="alert">{error} {btn("Retry", onRetry, "outline")}</div>}
    {!error && !data && <p className="section" role="status">Loading your progress…</p>}
    {data && <>
      <dl className="desk-tray">
        <div className="desk-goal"><dt className="tray-label">Daily goal</dt><dd className="tray-number">{raw(data.daily.completed, data.daily.goal)}</dd>
          <div className="diamond-goal" aria-hidden="true">
            {Array.from({ length: goal }, (_, index) => <i key={index} className={index < filled ? "done" : undefined} />)}
          </div></div>
        <div><dt className="tray-label">First-attempt accuracy</dt><dd className="tray-number">{data.firstAccuracy === null ? "—" : <>{data.firstAccuracy}<span>%</span></>}</dd>
          {data.firstAccuracy !== null && <AccuracyLine value={data.firstAccuracy} label="First-attempt accuracy" />}</div>
        <div><dt className="tray-label">Last mock score</dt><dd className="tray-number">{latest ? raw(latest.correct, latest.total) : "—"}</dd>
          {latest && <button className="text-link" onClick={() => navigate({ page: "mocks", id: latest.id })}>Your result ↗</button>}</div>
      </dl>
      <div className="desk-bottom">
        <section>
          <h3>What to work on next</h3>
          <div className="desk-list">
            <button type="button" onClick={() => navigate({ page: "bank" })}>
              <WorkshopIcon name="bank" /><span><strong>Question Bank</strong><small>Practise at your own pace</small></span><span className="strip-arrow" aria-hidden="true">↗</span>
            </button>
            {data.resume.mock && <button type="button" aria-label="Resume exam"
              onClick={() => navigate({ page: "mocks", id: data.resume.mock })}>
              <WorkshopIcon name="mock" /><span><strong>Resume exam</strong><small>The timer continues while you’re away.</small></span><span className="strip-arrow" aria-hidden="true">↗</span></button>}
            <button type="button" aria-label={data.resume.vocab ? "Resume vocabulary" : "Start 5-minute session"}
              onClick={() => navigate({ page: "vocab", id: data.resume.vocab, quick: !data.resume.vocab })}>
              <WorkshopIcon name="vocabulary" /><span><strong>{data.resume.vocab ? "Resume vocabulary" : "Start 5-minute session"}</strong>
                <small>{data.vocabulary.learned} known or learned · {data.vocabulary.due} due for review</small></span><span className="strip-arrow" aria-hidden="true">↗</span></button>
            <button type="button" onClick={() => navigate({ page: "mocks" })}>
              <WorkshopIcon name="mock" /><span><strong>Mock Tests</strong><small>{latest
                ? mockKindLabel(latest.kind) + " · " + latest.correct + " / " + latest.total + " · " + (latest.retake ? "Retake" : "First attempt")
                : "Practise under exam conditions"}</small></span><span className="strip-arrow" aria-hidden="true">↗</span></button>
            <button type="button" onClick={() => navigate({ page: "profile" })}>
              <WorkshopIcon name="profile" /><span><strong>{data.countdown == null ? "Set exam date" : "Update exam date"}</strong>
                <small>{data.countdown != null ? data.countdown + " days until your exam" : "Add your exam date in Profile."}</small></span><span className="strip-arrow" aria-hidden="true">↗</span></button>
          </div>
          {data.targetTotal !== null && <p className="small muted">Raw target {data.targetCorrect} / {data.targetTotal}</p>}
        </section>
        <section className="weak-panel">
          <h3>Focus area</h3>
          {weak ? <div className="weak-topic"><span>{weak.title}</span><strong>{weakAccuracy}%</strong>
            <AccuracyLine value={weakAccuracy} label="Focus-area accuracy" />
            <p>{weak.evidence} first attempts</p></div> : <p>Complete practice to see a focus area here.</p>}
          {weak && <strong>Review your mistakes.</strong>}
          <div><button className="text-link" onClick={() => navigate({ page: "analytics" })}>See topic analytics ↗</button></div>
        </section>
      </div>
      <div className="desk-bottom">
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
        </section>
        {best && <section><h3>Best full mock</h3><p>{raw(best.correct, best.total)} · Raw score</p>
          <button className="text-link" onClick={() => navigate({ page: "mocks", id: best.id })}>Review result ↗</button></section>}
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
