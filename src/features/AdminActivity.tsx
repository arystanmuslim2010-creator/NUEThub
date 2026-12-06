import { useEffect, useState } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { ApiError } from "../services/supabase/apiError";
import { contentFields } from "../services/supabase/content";
import { rpc } from "../services/supabase/rpc";

type Entry = { id: string; actor: string | null; action: string; kind: string; resource: string; date: string;
  reason: string | null; version: string | null };
const categories = [
  ["", "All events"], ["question", "Question Bank"], ["path", "Practice paths"], ["stage", "Stages"],
  ["mock", "Mock Tests"], ["word", "Vocabulary"], ["access_policy", "Access policy"],
];

export function AdminActivity({ heading = "Recent activity", allowVerification = false, limit = 20, paginated = false }: {
  heading?: string; allowVerification?: boolean; limit?: number; paginated?: boolean;
}) {
  const [entries, setEntries] = useState<Entry[]>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [mfa, setMfa] = useState(false);
  const [category, setCategory] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const reload = () => setAttempt((count) => count + 1);
  useEffect(() => {
    const stop = new AbortController();
    setError("");
    setMfa(false);
    const request = paginated ? rpc("admin_editorial_audit_page", {
      category: category || undefined, before_id: before,
    }, stop.signal) : rpc("admin_content_activity", {}, stop.signal);
    request.then((result) => {
      if (stop.signal.aborted) return;
      if (!Array.isArray(result)) throw new Error("Invalid activity response.");
      setEntries(result.map((entry) => {
        const row = contentFields(entry);
        if (typeof row.id !== "string" || typeof row.action !== "string" || typeof row.resource_kind !== "string" ||
          typeof row.resource_id !== "string" || typeof row.occurred_at !== "string") {
          throw new Error("Invalid activity record.");
        }
        return { id: row.id, actor: typeof row.actor_id === "string" ? row.actor_id : null, action: row.action,
          kind: row.resource_kind, resource: row.resource_id, date: row.occurred_at,
          reason: typeof row.reason === "string" ? row.reason : null, version: typeof row.version === "string" ? row.version : null };
      }));
    }).catch((cause) => {
      if (stop.signal.aborted) return;
      setEntries(null);
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
      setError(cause instanceof Error ? cause.message : "Activity could not be loaded.");
    });
    return () => stop.abort();
  }, [attempt, before, category, paginated]);

  return <section className="admin-activity stack">
    <div className="admin-section-head row between wraprow">
      <h2>{heading}</h2>
      {entries && <button className="btn outline smallbtn" onClick={reload}>Refresh</button>}
    </div>
    {paginated && <label className="field admin-audit-filter">Event category
      <select value={category} onChange={(event) => { setCategory(event.target.value); setCursors([]); }}>
        {categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>}
    {error ? <p role="alert">{error} {!mfa && <button className="btn outline smallbtn" onClick={reload}>Retry</button>}</p> :
      !entries ? <p role="status">Loading content activity…</p> : !entries.length ? <p>No content activity recorded.</p> : (
        <ul className="admin-activity-list">{entries.slice(0, limit).map((entry) => <li className="admin-activity-row" key={entry.id}>
          <i aria-hidden="true" />
          <div><strong>{entry.action.replace(/[._]/g, " ")}</strong>
            <small title={entry.resource}>{entry.kind} · {entry.actor ? "Staff " + entry.actor.slice(0, 8) : "System"}
              {entry.version && " · Version " + entry.version}</small>
            {entry.reason && <small>{entry.reason}</small>}</div>
          <time dateTime={entry.date}>{new Date(entry.date).toLocaleString()}</time>
        </li>)}</ul>
      )}
    {paginated && entries && <div className="row between">
      {cursors.length > 0 && <button className="btn outline smallbtn" onClick={() => setCursors((stack) => stack.slice(0,-1))}>Previous</button>}
      {entries.length > limit && <button className="btn outline smallbtn"
        onClick={() => setCursors((stack) => [...stack, entries[limit-1].id])}>Next</button>}
    </div>}
    {mfa && allowVerification && <RecentMfa allowEnrollment onVerified={reload} />}
  </section>;
}
