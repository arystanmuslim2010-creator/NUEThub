import { useEffect, useRef, useState } from "react";
import { bar, btn, header, icon, tag } from "../components/ui";
import { getBankTaxonomy, resumePracticeSession, type PracticeStart } from "../services/supabase/practice";
import { getPracticePath, saveAdaptivePreference } from "../services/supabase/path";

export type PracticeEntry = { start: Omit<PracticeStart, "request_id"> } | { sessionId: string };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Try again.";
const lockLabels: Record<string, string> = {
  premium_required: "Premium", prerequisite_required: "Complete the previous stage", unavailable: "Unavailable",
};

export function PathWorkspace({ onPractice, initialSubject, onSubject }: {
  onPractice: (entry: PracticeEntry) => void; initialSubject?: string; onSubject: (id: string) => void;
}) {
  const [subjects, setSubjects] = useState<Awaited<ReturnType<typeof getBankTaxonomy>>["subjects"]>([]);
  const [subject, setSubject] = useState<string>(null);
  const [path, setPath] = useState<Awaited<ReturnType<typeof getPracticePath>>>(null);
  const [active, setActive] = useState<string>(null);
  const [load, setLoad] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stageId, setStageId] = useState<string>(null);
  const request = useRef<{ revision: number; id: string }>(null);

  useEffect(() => {
    const operation = new AbortController();
    Promise.all([getBankTaxonomy(operation.signal), resumePracticeSession(undefined, operation.signal)]).then(([data, session]) => {
      if (operation.signal.aborted) return;
      setSubjects(data.subjects);
      setSubject((previous) => previous ?? data.subjects.find((item) => item.id === initialSubject)?.id ?? data.subjects[0]?.id ?? null);
      setActive(session?.status === "open" && (session.mode === "fixed" || session.mode === "adaptive") ? session.id : null);
    }).catch((cause) => { if (!operation.signal.aborted) setError(errorMessage(cause)); });
    return () => operation.abort();
  }, [load, initialSubject]);

  useEffect(() => {
    if (!subject) return;
    const operation = new AbortController();
    getPracticePath(subject, operation.signal).then((data) => {
      if (!operation.signal.aborted) setPath(data);
    }).catch((cause) => { if (!operation.signal.aborted) setError(errorMessage(cause)); });
    return () => operation.abort();
  }, [subject, load]);

  async function toggle() {
    if (!path || busy) return;
    setBusy(true);
    setError("");
    try {
      if (request.current?.revision !== path.revision) request.current = { revision: path.revision, id: crypto.randomUUID() };
      await saveAdaptivePreference(!path.adaptive, path.revision, request.current.id);
      setPath(await getPracticePath(subject));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const stages = path?.stages ?? [];
  const points = stages.map((_, index) => ({
    x: [18, 43, 22, 43][index % 4],
    y: stages.length === 1 ? 50 : 12 + 76 * index / (stages.length - 1),
  }));
  const routeLine = points.map(({ x, y }, index) => {
    if (!index) return `M${x},${y}`;
    const previous = points[index - 1];
    const middle = (previous.y + y) / 2;
    return `C${previous.x},${middle} ${x},${middle} ${x},${y}`;
  }).join(" ");
  const selected = stages.find((stage) => stage.id === stageId)
    ?? stages.find((stage) => !stage.completed && !stage.reason) ?? stages[0];
  const complete = stages.filter((stage) => stage.completed).length;
  const adaptive = path?.access.features.find((feature) => feature.code === "adaptive_path");
  const adaptiveAvailable = adaptive?.enabled && (adaptive?.limit == null || (adaptive.used ?? 0) < adaptive.limit);
  return (
    <div className="wrap">
      {header("Daily preparation", "Practice Path", "Build skills progressively. Turn on Adaptive Path to focus on gaps.",
        <button className="switch" role="switch" aria-checked={path?.adaptive ?? false} disabled={!path || busy} onClick={toggle}>
          <span className="switchTrack" />Adaptive Path
        </button>)}
      <div className="tabs">
        {subjects.map((item) => (
          <button key={item.id} className={item.id === subject ? "active" : ""} disabled={busy}
            onClick={() => { if (item.id !== subject) onSubject(item.id); }}>{item.title}</button>
        ))}
      </div>
      {error && <p className="notice" role="alert">{error} {btn("Reload", () => { setError(""); setLoad((key) => key + 1); },
        "outline smallbtn")}</p>}
      {active && <div className="section notice row between wraprow"><span>You have a practice session in progress.</span>
        {btn("Resume practice", () => onPractice({ sessionId: active }), "outline smallbtn")}</div>}
      <div className="section path-map-layout" aria-busy={busy || (!path && !error)}>
        <div className="route-map-sheet">
          <div className="row between">
            <div>
              <h2 style={{ margin: "9px 0" }}>{path?.adaptive ? "Recommended for you" : "Your structured path"}</h2>
            </div>
            {path && tag(path.adaptive ? "Personalized" : "Sequenced", path.adaptive ? "blue" : "")}
          </div>
          {path?.adaptive ? <>
            <div className="softcard" style={{ margin: "14px 0" }}>
              <h3>{subjects.find((item) => item.id === subject)?.title}</h3>
              <p className="small muted" style={{ margin: "14px 0" }}>
                Prioritizes weak or untested concepts and questions you previously missed.
              </p>
              {btn(<>Start adaptive session {icon("arrow", 15)}</>, () =>
                onPractice({ start: { mode: "adaptive", subject_id: subject } }), "primary", { disabled: !adaptiveAvailable })}
              {!adaptiveAvailable && <p className="small muted">Adaptive access is currently unavailable.</p>}
            </div>
            <div className="notice">Switching modes keeps your completed fixed stages.</div>
            <div className="line" /><h3>Structured milestones</h3>
          </> : <p className="muted small" style={{ margin: "8px 0 15px" }}>
            Finish each milestone to unlock the next one. Each stage has its own passing score.
          </p>}
          {!path ? !error && <p role="status">Loading practice path…</p> :
            stages.length === 0 ? <p className="empty">No published stages.</p> :
              <ol className="route-map-stages" aria-label="Fixed milestones" style={{ minHeight: Math.max(395, stages.length * 72) }}>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path d={routeLine} vectorEffect="non-scaling-stroke" />
                </svg>
                {stages.map((stage, index) => <li key={stage.id}>
                  <button type="button" className="route-map-stage" aria-pressed={stage.id === selected?.id}
                    style={{ left: points[index].x + "%", top: points[index].y + "%" }}
                    onClick={() => setStageId(stage.id)}>
                    <span className={"stage-icon " + (stage.completed ? "done" : stage.reason ? "" : "ready")}>
                      {stage.completed ? icon("check", 20) : stage.reason ? icon("lock", 16) : index + 1}
                    </span>
                    <span><b>{stage.title}</b><small>{stage.completed ? "Completed" :
                      stage.reason ? lockLabels[stage.reason] ?? "Locked" : "Ready"}</small></span>
                  </button>
                </li>)}
              </ol>}
        </div>
        <div className="stack">
          {selected && <section className="stage-inspector stack" aria-label="Selected milestone">
            <h2>{selected.title}</h2>
            {selected.description && <p className="muted">{selected.description}</p>}
            <dl className="stage-metrics num">
              <div><dt>Passing score</dt><dd>{(selected.threshold / 100).toLocaleString()}%</dd></div>
              <div><dt>Questions</dt><dd>{selected.count}</dd></div>
            </dl>
            {selected.reason && <p className="muted">{lockLabels[selected.reason] ?? "Locked"}</p>}
            <div className="row wraprow">
              {selected.evidence && btn("Review", () => onPractice({ sessionId: selected.evidence }), "outline")}
              {!selected.reason && btn(selected.completed ? "Retry" : "Start stage",
                () => onPractice({ start: { mode: "fixed", stage_id: selected.id } }), "primary")}
            </div>
          </section>}
          <div className="card">
            <div className="label">Structured milestones</div>
            <div className="metric">{complete} <small>/ {stages.length}</small></div>
            {bar(stages.length ? complete / stages.length * 100 : 0, true)}
            {path?.daily && <p className="small muted" style={{ marginTop: "15px" }}>
              Daily goal · {path.daily.completed} / {path.daily.goal} questions checked
            </p>}
          </div>
          <div className="card">
            <h3>How the two modes work</h3><div className="line" />
            <div className="row"><div className="iconbox">{icon("book")}</div><div>
              <b>Fixed</b><p className="small muted">Administrator-authored stages in a preset order.</p>
            </div></div><div className="line" />
            <div className="row"><div className="iconbox blue">{icon("target")}</div><div>
              <b>Adaptive</b><p className="small muted">A targeted selection from the question bank based on your first attempts.</p>
            </div></div>
          </div>
        </div>
      </div>
    </div>
  );
}
