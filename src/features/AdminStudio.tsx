import { useEffect, useState, type ReactNode } from "react";
import { adminHref, navigateWorkspace } from "../app/workspaceRoutes";
import { contentFields } from "../services/supabase/content";
import { rpc } from "../services/supabase/rpc";
import { DiamondField } from "../landing/DiamondField";
import { AdminActivity } from "./AdminActivity";

const collections = [["bank", "Bank questions"], ["path", "Practice stages"],
  ["mocks", "Mock tests"], ["vocab", "Vocabulary words"]] as const;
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

export function AdminStudio({ publisher, reports }: { publisher: boolean; reports: ReactNode }) {
  const [data, setData] = useState<StudioOverview>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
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
    return () => stop.abort();
  }, [attempt, publisher]);
  return <AdminStudioView data={data} loading={loading} error={error} publisher={publisher}
    reports={reports} onRetry={() => setAttempt((value) => value + 1)} />;
}

export function AdminStudioView({ data, loading = false, error = "", publisher, reports, onRetry }: {
  data: StudioOverview | null; loading?: boolean; error?: string; publisher: boolean; reports?: ReactNode; onRetry?: () => void;
}) {
  const [queue, setQueue] = useState<"all" | "drafts" | "reports">("all");
  function showQueue(next: typeof queue) {
    setQueue(next);
    document.getElementById("admin-work-queue")?.focus();
  }
  const total = data && data.openReports !== null ? data.draftTotal + data.openReports : null;
  return <div className="content-studio">
    <div className="admin-intro-grid">
      <section className="admin-feature">
        <div className="admin-feature-art"><DiamondField still /></div>
        <h2>{data ? <><span>{data.draftTotal}</span> {data.draftTotal === 1 ? "working draft" : "working drafts"}.</> : "Review your catalogue."}</h2>
        <p className="muted">Review content revisions before publication, or follow up on learner reports.</p>
        <button className="btn primary" onClick={() => showQueue("drafts")}>Review drafts</button>
      </section>
      <section className="admin-queue-aside">
        <h2>Needs attention</h2>
        {publisher && <button className="studio-attention" onClick={() => showQueue("reports")}>
          <strong>{data?.openReports ?? "—"}</strong><span>Open reports</span></button>}
        <button className="studio-attention" onClick={() => showQueue("all")}>
          <strong>{total ?? "—"}</strong><span>Work items</span></button>
      </section>
    </div>
    {loading && <p role="status">Loading catalogue overview…</p>}
    {error && <p role="alert">{error} <button className="btn outline smallbtn" onClick={onRetry}>Retry</button></p>}
    <div className="admin-figures">
      {collections.map(([id, label]) => <button key={id} type="button" onClick={() => navigateWorkspace(adminHref(id))}>
        <strong>{data?.published[id] ?? "—"}</strong><span>{label}</span><small>Published items</small>
      </button>)}
    </div>
    <div className="admin-content-grid">
      <section id="admin-work-queue" tabIndex={-1}>
        <div className="row between wraprow">
          <h2>Work queue</h2>
          <div className="admin-queue-tabs" aria-label="Filter work queue">
            {(["all", "drafts", ...(publisher ? ["reports"] : [])] as const).map((choice: typeof queue) =>
              <button key={choice} type="button" aria-pressed={queue === choice} onClick={() => setQueue(choice)}>
                {{ all: "All", drafts: "Drafts", reports: "Reports" }[choice]}
              </button>)}
          </div>
        </div>
        {queue !== "reports" && <div className="admin-queue-list">
          {data?.drafts.map((item) => <button key={item.collection + item.id}
            onClick={() => navigateWorkspace(adminHref(item.collection, item.id, item.pathId))}>
            <span><b>{item.title}</b><small>{collections.find(([id]) => id === item.collection)?.[1]}</small></span>
            <span className="tag">Working draft</span>
          </button>)}
          {data?.draftTotal === 0 && <p className="muted">No working drafts.</p>}
          {data && data.draftTotal > data.drafts.length && <p className="muted small">Showing the {data.drafts.length} most recent drafts.</p>}
        </div>}
        {publisher && queue !== "drafts" && <div className="section stack"><h3>Learner reports</h3>{reports}</div>}
      </section>
      <aside className="admin-library">
        <h2>Content library</h2>
        {[...collections].map(([id, label]) => <button key={id} onClick={() => navigateWorkspace(adminHref(id))}>
          <span>{label}</span><small>{data && data.published[id] + " published"}</small>
        </button>)}
        {publisher && <button onClick={() => navigateWorkspace(adminHref("students"))}>Students</button>}
      </aside>
    </div>
    {publisher && data?.openReports != null && <div className="section"><AdminActivity /></div>}
  </div>;
}
