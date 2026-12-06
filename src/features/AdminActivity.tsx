import { useEffect, useState } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { ApiError } from "../services/supabase/apiError";
import { contentFields } from "../services/supabase/content";
import { rpc } from "../services/supabase/rpc";

type Entry = { id: string; actor: string | null; action: string; kind: string; resource: string; date: string };

export function AdminActivity({ heading = "Recent activity", allowVerification = false, limit = 20 }: {
  heading?: string; allowVerification?: boolean; limit?: number;
}) {
  const [entries, setEntries] = useState<Entry[]>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [mfa, setMfa] = useState(false);
  const reload = () => setAttempt((count) => count + 1);
  useEffect(() => {
    const stop = new AbortController();
    setError("");
    setMfa(false);
    rpc("admin_content_activity", {}, stop.signal).then((result) => {
      if (stop.signal.aborted) return;
      if (!Array.isArray(result)) throw new Error("Invalid activity response.");
      setEntries(result.map((entry) => {
        const row = contentFields(entry);
        if (typeof row.id !== "string" || typeof row.action !== "string" || typeof row.resource_kind !== "string" ||
          typeof row.resource_id !== "string" || typeof row.occurred_at !== "string") {
          throw new Error("Invalid activity record.");
        }
        return { id: row.id, actor: typeof row.actor_id === "string" ? row.actor_id : null, action: row.action,
          kind: row.resource_kind, resource: row.resource_id, date: row.occurred_at };
      }));
    }).catch((cause) => {
      if (stop.signal.aborted) return;
      setEntries(null);
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
      setError(cause instanceof Error ? cause.message : "Activity could not be loaded.");
    });
    return () => stop.abort();
  }, [attempt]);

  return <section className="admin-activity stack">
    <div className="admin-section-head row between wraprow">
      <h2>{heading}</h2>
      {entries && <button className="btn outline smallbtn" onClick={reload}>Refresh</button>}
    </div>
    {error ? <p role="alert">{error} {!mfa && <button className="btn outline smallbtn" onClick={reload}>Retry</button>}</p> :
      !entries ? <p role="status">Loading content activity…</p> : !entries.length ? <p>No content activity recorded.</p> : (
        <ul className="admin-activity-list">{entries.slice(0, limit).map((entry) => <li className="admin-activity-row" key={entry.id}>
          <i aria-hidden="true" />
          <div><strong>{entry.action.replace(/[._]/g, " ")}</strong>
            <small title={entry.resource}>{entry.kind} · {entry.actor ? "Staff " + entry.actor.slice(0, 8) : "System"}</small></div>
          <time dateTime={entry.date}>{new Date(entry.date).toLocaleString()}</time>
        </li>)}</ul>
      )}
    {mfa && allowVerification && <RecentMfa allowEnrollment onVerified={reload} />}
  </section>;
}
