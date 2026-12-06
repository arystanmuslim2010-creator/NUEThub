import { useEffect, useState, type ReactNode } from "react";
import { adminHref, navigateWorkspace } from "../app/workspaceRoutes";
import { contentFields } from "../services/supabase/content";
import { rpc } from "../services/supabase/rpc";
import { DiamondField } from "../landing/DiamondField";
import { AdminActivity } from "./AdminActivity";
import { WorkshopIcon } from "../components/WorkshopIcon";
import { getStudentSummary, type StudentSummary } from "../services/supabase/studentSupport";
import "./content-studio.css";

const collections = [
  ["bank", "Bank questions", "Question Bank", "bank"],
  ["path", "Practice stages", "Practice Path", "practice"],
  ["mocks", "Mock tests", "Mock Tests", "mock"],
  ["vocab", "Vocabulary words", "Vocabulary", "vocabulary"],
] as const;
type Collection = typeof collections[number][0];
type QueueItem = { id: string; collection: Collection; title: string; updatedAt: string; pathId?: string };
export type StudioOverview = {
  published: Record<Collection, number>; drafts: QueueItem[]; draftTotal: number; openReports: number | null;
};

async function loadStudio(signal: AbortSignal): Promise<StudioOverview> {
  const payload = contentFields(await rpc("admin_content_overview", {}, signal));
  const figures = contentFields(payload.published);
  const count = (value: unknown) => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw Error("Invalid catalogue count.");
    return value;
  };
  if (!Array.isArray(payload.drafts)) throw Error("Invalid draft queue.");
  const drafts = payload.drafts.map((entry): QueueItem => {
    const row = contentFields(entry);
    const collection = collections.find(([id]) => id === row.collection)?.[0];
    if (!collection || typeof row.id !== "string" || typeof row.title !== "string" || typeof row.updated_at !== "string") {
      throw Error("Invalid draft entry.");
    }
    return { id: row.id, collection, title: row.title, updatedAt: row.updated_at,
      pathId: typeof row.parent_id === "string" ? row.parent_id : undefined };
  });
  return {
    published: { bank: count(figures.bank), path: count(figures.path), mocks: count(figures.mocks), vocab: count(figures.vocab) },
    drafts, draftTotal: count(payload.draft_total),
    openReports: payload.open_reports === null ? null : count(payload.open_reports),
  };
}

export function AdminStudio({ publisher, reports }: { publisher: boolean; reports: (refresh: () => void) => ReactNode }) {
  const [data, setData] = useState<StudioOverview>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [students, setStudents] = useState<StudentSummary>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    setLoading(true);
    setError("");
    loadStudio(stop.signal).then((overview) => {
      if (!stop.signal.aborted) setData(overview);
    }).catch((cause) => {
      if (!stop.signal.aborted) setError(cause instanceof Error ? cause.message : "The catalogue could not be loaded.");
    }).finally(() => { if (!stop.signal.aborted) setLoading(false); });
    if (publisher) void getStudentSummary(stop.signal).then((value) => {
      if (!stop.signal.aborted) setStudents(value);
    }).catch(() => { if (!stop.signal.aborted) setStudents(null); });
    return () => stop.abort();
  }, [attempt, publisher]);
  const refresh = () => setAttempt((value) => value + 1);
  return <AdminStudioView data={data} loading={loading} error={error} publisher={publisher} students={students}
    reports={publisher ? reports(refresh) : undefined} onRetry={refresh} />;
}

export function AdminStudioView({ data, loading = false, error = "", publisher, reports, onRetry, students }: {
  data: StudioOverview | null; loading?: boolean; error?: string; publisher: boolean; reports?: ReactNode; onRetry?: () => void;
  students?: StudentSummary;
}) {
  const [queue, setQueue] = useState<"all" | "drafts" | "reports">("all");
  function showQueue(next: typeof queue) {
    setQueue(next);
    document.getElementById("admin-work-queue")?.focus();
  }
  const total = data ? publisher ? data.openReports === null ? null : data.draftTotal + data.openReports : data.draftTotal : null;
  const tabs = [{ id: "all", label: "All", count: total }, { id: "drafts", label: "Drafts", count: data?.draftTotal },
    ...(publisher ? [{ id: "reports", label: "Reports", count: data?.openReports }] : [])] as
    { id: typeof queue; label: string; count: number | null | undefined }[];
  return <div className="content-studio">
    <div className="admin-hero">
      <section className="admin-feature">
        <div className="admin-feature-art"><DiamondField still /></div>
        <h2>{data ? <><span>{data.draftTotal}</span> {data.draftTotal === 1 ? "working draft" : "working drafts"}.</> : "Review your catalogue."}</h2>
        <p className="muted">Review content revisions before publication, or follow up on learner reports.</p>
        <button className="primary" onClick={() => showQueue("drafts")}>Review drafts <span aria-hidden="true">↗</span></button>
      </section>
      <section className="admin-queue-aside">
        <h2>Needs attention</h2>
        {publisher && <button className="admin-inbox-row" onClick={() => showQueue("reports")}>
          <strong>{data?.openReports ?? "—"}</strong><span>Open reports<small>Review learner feedback</small></span>
          <em aria-hidden="true">↗</em></button>}
        <button className="admin-inbox-row" onClick={() => showQueue("all")}>
          <strong>{total ?? "—"}</strong><span>Work items<small>{publisher ? "All drafts and reports" : "All drafts"}</small></span>
          <em aria-hidden="true">↗</em></button>
      </section>
    </div>
    {loading && <p role="status">Loading catalogue overview…</p>}
    {error && <p role="alert">{error} <button className="btn outline smallbtn" onClick={onRetry}>Retry</button></p>}
    <div className="admin-figures">
      {collections.map(([id, label]) => <button className="admin-figure" key={id} type="button" onClick={() => navigateWorkspace(adminHref(id))}>
        <strong>{data?.published[id] ?? "—"}</strong><span>{label}</span><small>Published items ↗</small>
      </button>)}
    </div>
    <div className="admin-content-grid">
      <div>
      <section className="admin-section" id="admin-work-queue" tabIndex={-1}>
        <div className="admin-section-head">
          <h2>Work queue</h2>
          <div className="admin-queue-tabs" aria-label="Filter work queue">
            {tabs.map(({ id, label, count }) =>
              <button key={id} type="button" aria-pressed={queue === id} onClick={() => setQueue(id)}>
                {label}{count != null && " · " + count}
              </button>)}
          </div>
        </div>
        {queue !== "reports" && <div className="admin-queue-list">
          {data?.drafts.map((item) => {
            const [, , collection, mark] = collections.find(([id]) => id === item.collection);
            return <button className="admin-task" key={item.collection + item.id}
              onClick={() => navigateWorkspace(adminHref(item.collection, item.id, item.pathId))}>
              <span className="admin-task-mark"><WorkshopIcon name={mark} /></span>
              <span className="admin-task-copy"><strong>{item.title}</strong><small>{collection} · <time dateTime={item.updatedAt}>
                {new Date(item.updatedAt).toLocaleDateString()}</time></small></span>
              <span className="admin-status">Working draft</span><span className="admin-task-arrow" aria-hidden="true">↗</span>
            </button>;
          })}
          {data?.draftTotal === 0 && <p className="muted">No working drafts.</p>}
          {data && data.draftTotal > data.drafts.length && <p className="muted small">Showing the {data.drafts.length} most recent drafts.</p>}
        </div>}
        {publisher && queue !== "drafts" && <div className="studio-reports">{reports}</div>}
      </section>
      {publisher && data?.openReports != null && <AdminActivity limit={5} />}
      </div>
      <aside>
        <section className="admin-library">
        <div className="admin-section-head"><h2>Content library</h2></div>
        {collections.map(([id, , collection, mark]) => <button className="admin-library-row" key={id} onClick={() => navigateWorkspace(adminHref(id))}>
          <span className="admin-task-mark"><WorkshopIcon name={mark} /></span>
          <span><strong>{collection}</strong><small>{data && data.published[id] + " published"}</small></span>
          <span className="admin-task-arrow" aria-hidden="true">↗</span>
        </button>)}
        </section>
        {publisher && <section className="admin-section admin-students-mini">
          <h2>Students</h2>
          <strong>{students?.total ?? "—"}</strong>
          <p>{students ? "Learner accounts · " + students.premium + " Premium" : "Account support and access"}</p>
          {students && <div className="admin-mini-meter" aria-hidden="true">
            <i style={{ width: (students.total ? 100 * students.premium / students.total : 0) + "%" }} />
          </div>}
          <button className="secondary" onClick={() => navigateWorkspace(adminHref("students"))}>Manage students <span aria-hidden="true">↗</span></button>
        </section>}
      </aside>
    </div>
  </div>;
}
