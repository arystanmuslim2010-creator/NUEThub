import { useEffect,useRef,useState } from "react";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { btn,header,icon,tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { getExamHistory,listMockTests,resumeExam,startCustomTest,startMockTest,
  type CustomMockRequest,type ExamSnapshot } from "../services/supabase/exam";
import { getBankTaxonomy } from "../services/supabase/practice";
import { ExamPlayer } from "./ExamPlayer";

const filters = [["all","All tests"],["solved","Completed"],["unsolved","Not started"],["full","Full exam"],
  ["math","Mathematics"],["thinking","CT + Problem Solving"]] as const;
type Filter = typeof filters[number][0];
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The mock tests could not be loaded.";

export function MockWorkspace({ attemptId, onSession, onReturn }: {
  attemptId?: string; onSession: (id: string) => void; onReturn: () => void;
}) {
  const [filter,setFilter] = useState<Filter>("all");
  const [catalog,setCatalog] = useState<Awaited<ReturnType<typeof listMockTests>>>(null);
  const [history,setHistory] = useState<Awaited<ReturnType<typeof getExamHistory>>>([]);
  const [current,setCurrent] = useState<ExamSnapshot>(null);
  const [active,setActive] = useState<string>(null);
  const [cursor,setCursor] = useState<string>(null);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [reload,setReload] = useState(0);
  const [dialog,setDialog] = useState(false);
  const [subjects,setSubjects] = useState<Awaited<ReturnType<typeof getBankTaxonomy>>["subjects"]>([]);
  const [topics,setTopics] = useState<Awaited<ReturnType<typeof getBankTaxonomy>>["topics"]>([]);
  const [subject,setSubject] = useState("");
  const pending = useRef(false);
  const retry = useRef<() => void>(null);
  const kind = filter === "full" || filter === "math" || filter === "thinking" ? filter : undefined;

  useEffect(() => {
    if (current) return;
    const operation = new AbortController();
    setLoading(true);
    Promise.all([listMockTests(kind,cursor ?? undefined,operation.signal),getExamHistory(operation.signal),
      resumeExam(attemptId,operation.signal),getBankTaxonomy(operation.signal)])
      .then(([available,completed,snapshot,taxonomy]) => {
        if (operation.signal.aborted) return;
        setCatalog(available);
        setHistory(completed);
        setActive(snapshot && ["active","between"].includes(snapshot.status) ? snapshot.id : null);
        setSubjects(taxonomy.subjects);
        setTopics(taxonomy.topics);
        if (attemptId) {
          if (!snapshot) throw new ApiError("NOT_FOUND");
          setCurrent(snapshot);
        }
      }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  },[kind,cursor,current,reload,attemptId]);

  function run(operation: () => Promise<ExamSnapshot>) {
    if (pending.current) return;
    pending.current = true;
    retry.current = null;
    setBusy(true);
    setError("");
    void operation().then((snapshot) => {
      if (!snapshot) throw new ApiError("NOT_FOUND");
      setCurrent(snapshot);
      setDialog(false);
      onSession(snapshot.id);
      window.scrollTo(0,0);
    }).catch((cause) => {
      if (cause instanceof ApiError && cause.retryable) retry.current = () => run(operation);
      if (cause instanceof ApiError && cause.code === "ACTIVE_SESSION" && typeof cause.details.attemptId === "string") {
        setActive(cause.details.attemptId);
        setDialog(false);
      }
      setError(message(cause));
    }).finally(() => { pending.current = false; setBusy(false); });
  }
  function open(id: string) { run(() => resumeExam(id)); }
  function start(id: string) {
    const request = crypto.randomUUID();
    run(() => startMockTest(id,request));
  }

  if (current) return <ExamPlayer key={current.id} initial={current} onBack={onReturn} />;

  const all = catalog?.items ?? [];
  const papers = all.filter((paper) => filter === "solved" ? Boolean(paper.latest) : filter === "unsolved" ? !paper.latest : true);
  const availability = catalog?.access.features.find((item) => item.code === "custom_mock")?.enabled === true;
  const alert = error && <div className="notice" role="alert">{error} {retry.current ?
    btn("Retry",retry.current,"outline smallbtn",{ disabled: busy }) :
    btn("Reload",() => { setError("");setReload((key) => key + 1); },"outline smallbtn",{ disabled: busy })}</div>;
  return <div className="wrap exam-desk">
    {header("Exam readiness","Mock Tests","Full-length simulations and focused sections. Practice under time pressure.")}
    {alert}
    {active && <div className="card row between wraprow" style={{ marginBottom: "18px" }}>
      <div><h3>Exam in progress</h3><p className="small muted">Your test clock continues while you’re away.</p></div>
      {btn("Resume exam",() => open(active),"primary",{ disabled: busy })}
    </div>}
    <div className="row wraprow between"><div className="chips">{filters.map(([value,label]) => (
      <button type="button" className={"chip " + (filter === value ? "active" : "")} aria-pressed={filter === value} key={value} disabled={busy}
        onClick={() => { setFilter(value);setCursor(null);setError(""); }}>{label}</button>
    ))}</div></div>
    <div className="section">
      <div className="exam-ledger">
        {loading && !catalog ? <div className="card empty" role="status">Loading mock tests…</div> :
          papers.length === 0 ? <div className="card empty">No tests for this filter.</div> : papers.map((paper) => (
            <article className="card exam-ledger-row" key={paper.id}>
              <div>
              <div className="row between"><div className="iconbox">{icon("clock",22)}</div>
                {tag(paper.latest ? "Completed" : "Not started",paper.latest ? "good" : "")}</div>
              <h2 style={{ fontSize: "21px",margin: "17px 0 9px" }}>{paper.title}</h2>
              {paper.description && <p className="muted small">{paper.description}</p>}
              <div className="chips">{tag(paper.sections.reduce((sum,section) => sum+section.durationSeconds,0)/60 + " min")}
                {tag(paper.sections.reduce((sum,section) => sum+section.count,0) + " questions")}
                {paper.preview && catalog.access.plan === "free" && tag("Free preview")}</div>
              </div>
              <div><div className="label">Latest raw result</div>
              <div className="metric" style={{ marginTop: "9px" }}>{paper.latest ? <>{paper.latest.correct} <small>/ {paper.latest.total}</small></> : "—"}</div></div>
              <div className="row wraprow">
                {paper.lock ? <span className="small muted">{paper.lock === "quota_exhausted" ? "Free preview already used" : "Premium"}</span> :
                  btn(paper.latest ? "Retake" : "Start test",() => start(paper.id),"primary",{ disabled: busy || loading })}
                {paper.latest && btn("Review",() => open(paper.latest.id),"outline",{ disabled: busy })}
              </div>
            </article>
          ))}
      </div>
      {(cursor || catalog?.next) && <div className="row wraprow">
        {cursor && btn("First page",() => setCursor(null),"outline smallbtn",{ disabled: loading || busy })}
        {catalog?.next && btn("Next page",() => setCursor(catalog.next),"outline smallbtn",{ disabled: loading || busy })}
      </div>}
    </div>
    <div className="section">
      <div className="card main-split" style={{ alignItems: "center" }}>
        <div><h2 style={{ margin: "8px 0" }}>Build your own practice test</h2>
          <p className="muted">Choose a subject, question count and time limit. Questions come from the published Question Bank.</p></div>
        <div style={{ textAlign: "right" }}>{btn(<>Customize {icon("arrow",15)}</>,() => { setSubject("");setDialog(true); },
          "outline",{ disabled: !availability || busy || loading })}{!availability && !loading && <p className="small muted">Premium</p>}</div>
      </div>
    </div>
    {history.length > 0 && <div className="section card stack"><h2>Test history</h2>
      {history.map((item) => <div key={item.id} className="row between wraprow">
        <div><b>{item.title}</b> {item.retake && tag("Retake")}<p className="small muted">{new Date(item.finishedAt).toLocaleDateString()}</p></div>
        <div>{item.correct} / {item.total} {btn("Review",() => open(item.id),"outline smallbtn",{ disabled: busy })}</div>
      </div>)}
    </div>}
    {dialog && <WorkspaceDialog title="Custom timed test" busy={busy} onClose={() => setDialog(false)}>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const topic = String(form.get("topic") ?? "");
        const settings: CustomMockRequest = { count: Number(form.get("count")),duration_seconds: Number(form.get("minutes"))*60,
          subject_id: subject || undefined,topic_ids: topic ? [topic] : undefined,difficulty: String(form.get("difficulty") ?? "") || undefined };
        const request = crypto.randomUUID();
        run(() => startCustomTest(settings,request));
      }}>
        <label className="field">Subject<select name="subject" value={subject} onChange={(event) => setSubject(event.currentTarget.value)}>
          <option value="">All subjects</option>{subjects.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select></label>
        <label className="field">Topic<select name="topic" key={subject}>
          <option value="">All topics</option>{topics.filter((item) => !subject || item.subjectId === subject)
            .map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select></label>
        <label className="field">Difficulty<select name="difficulty">
          <option value="">All difficulties</option><option value="easy">Easy</option>
          <option value="medium">Medium</option><option value="hard">Hard</option>
        </select></label>
        <div className="grid2"><label className="field">Questions<input name="count" type="number" min={1} max={60} defaultValue={15} required /></label>
          <label className="field">Minutes<input name="minutes" type="number" min={5} max={120} defaultValue={30} required /></label></div>
        {alert}
        <div className="row between">{btn("Cancel",() => setDialog(false),"outline",{ type: "button",disabled: busy })}
          {btn("Start test",undefined,"primary",{ type: "submit",disabled: busy })}</div>
      </form>
    </WorkspaceDialog>}
  </div>;
}
