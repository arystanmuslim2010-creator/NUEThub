import { useEffect, useState } from "react";
import { adminHref, navigateWorkspace } from "../app/workspaceRoutes";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { ApiError } from "../services/supabase/apiError";
import { rpc } from "../services/supabase/rpc";
import { contentFields } from "../services/supabase/content";
import { StaffBankWorkspace } from "./StaffBankWorkspace";

const families = [["bank", "Question Bank"], ["path", "Practice Path"], ["mocks", "Mock Tests"], ["vocab", "Vocabulary"]] as const;
type Family = typeof families[number][0];
type Item = { id: string; title: string; date: string; revision: number; version: number; reason: string;
  actor: string | null; pathId: string | undefined; restored: boolean };

export function AdminArchive({ publisher }: { publisher: boolean }) {
  const [family, setFamily] = useState<Family>("bank");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string[]>([]);
  const [rows, setRows] = useState<Item[]>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [review, setReview] = useState<{ item: Item; operation: "restore" | "discard"; requestId: string }>(null);
  const [notice, setNotice] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mfa, setMfa] = useState(false);
  const after = cursor.at(-1);

  useEffect(() => {
    if (family === "bank") return;
    const stop = new AbortController();
    setRows(null);
    setError("");
    rpc("admin_catalog_archive", { collection: family, search: query, after_id: after }, stop.signal).then((payload) => {
      if (stop.signal.aborted) return;
      if (!Array.isArray(payload)) throw new Error("Invalid archive response.");
      setRows(payload.map((entry) => {
        const row = contentFields(entry);
        if (typeof row.id !== "string" || typeof row.title !== "string" || typeof row.updated_at !== "string" ||
          typeof row.change_revision !== "number" || typeof row.version_no !== "number") throw new Error("Invalid archive record.");
        return { id: row.id, title: row.title, date: row.updated_at, revision: row.change_revision, version: row.version_no,
          reason: typeof row.reason === "string" ? row.reason : "", actor: typeof row.actor_id === "string" ? row.actor_id : null,
          pathId: typeof row.path_id === "string" ? row.path_id : undefined, restored: row.status === "draft" };
      }));
    }).catch((cause) => {
      if (!stop.signal.aborted) setError(cause instanceof Error ? cause.message : "Archive could not be loaded.");
    });
    return () => stop.abort();
  }, [family, query, after, attempt]);

  function open(item: Item, operation: "restore" | "discard") {
    setReview({ item, operation, requestId: crypto.randomUUID() });
    setReviewError("");
    setMfa(false);
  }

  async function apply(reason: string) {
    if (!review || busy) return;
    setReviewError("");
    setBusy(true);
    try {
      await rpc("admin_change_archive_draft", {
        collection: family, item_id: review.item.id, expected_revision: review.item.revision,
        operation: review.operation, reason, request_id: review.requestId,
      });
      setNotice(review.operation === "restore"
        ? review.item.title + " was restored as an unpublished draft." : "The item was returned to the archive.");
      setReview(null);
      setAttempt((n) => n + 1);
    } catch (cause) {
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
      setReviewError(cause instanceof Error ? cause.message : "The archive operation could not be completed.");
    } finally { setBusy(false); }
  }

  return <div className="admin-catalogue stack">
    <div className="ad-head"><div><h2>Archived content</h2>
      <p>Withdrawn items retain version history. Restoration always creates an unpublished draft.</p></div></div>
    <nav className="admin-queue-tabs" aria-label="Archived collections">
      {families.map(([id, label]) => <button className="btn outline" type="button" aria-pressed={family === id} key={id}
        onClick={() => { setFamily(id); setQuery(""); setCursor([]); setNotice(""); }}>{label}</button>)}
    </nav>
    {family === "bank" ? <StaffBankWorkspace publisher={publisher} archive /> : <>
      <form key={family} className="ad-filters" onSubmit={(event) => {
        event.preventDefault();
        setCursor([]);
        setQuery(String(new FormData(event.currentTarget).get("search") ?? "").trim());
      }}>
        <input name="search" type="search" aria-label="Search archived titles" placeholder="Find an archived item…" maxLength={100} />
        <button className="btn outline">Search</button>
      </form>
      {notice && <p className="notice" role="status">{notice}</p>}
      {error ? <p role="alert">{error} <button className="btn outline smallbtn" onClick={() => setAttempt((n) => n + 1)}>Retry</button></p> :
        !rows ? <p role="status">Loading archive…</p> : !rows.length ? <p className="admin-empty" role="status">No matching archived items.</p> :
          <table className="ad-list"><thead><tr><th>Item</th><th>Type</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>{rows.slice(0, 25).map((row) => {
              const draftPath = row.restored ? adminHref(family, row.id, row.pathId) : null;
              return <tr key={row.id}>
                <td><strong className="ad-row-title">{row.title}</strong>
                  <small>{row.reason && row.reason + " · "}<time dateTime={row.date}>{new Date(row.date).toLocaleDateString()}</time>
                    {row.actor && " · Staff " + row.actor.slice(0, 8)}</small></td>
                <td>{families.find(([id]) => id === family)?.[1]}<small className="ad-version">Archived version {row.version}</small></td>
                <td><span className={"ad-status " + (row.restored ? "draft" : "archived")}>{row.restored ? "Restored draft" : "Archived"}</span></td>
                <td>{publisher && (draftPath ? <div className="row wraprow">
                  <a className="btn outline smallbtn" href={draftPath} onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    navigateWorkspace(draftPath);
                  }}>Open draft</a>
                  <button className="btn outline smallbtn" onClick={() => open(row, "discard")}>Discard restored draft</button>
                </div> : <button className="btn outline smallbtn" onClick={() => open(row, "restore")}>Restore ↗</button>)}</td>
              </tr>;
            })}</tbody></table>}
      <div className="row between">
        {cursor.length > 0 && <button className="btn outline" onClick={() => setCursor((stack) => stack.slice(0,-1))}>Previous</button>}
        {rows?.length > 25 && <button className="btn outline" onClick={() => setCursor((stack) => [...stack, rows[24].id])}>Next</button>}
      </div>
    </>}
    {review && <WorkspaceDialog title={review.operation === "restore" ? "Restore as draft" : "Discard restored draft?"}
      className="ad-archive-dialog" busy={busy} onClose={() => setReview(null)}>
      <p><strong>{review.item.title}</strong> · revision {review.item.revision}</p>
      <p>{review.operation === "restore"
        ? "Clone the archived version into a working draft. Review and publication are required before it returns to the catalogue."
        : "The working draft will be removed from the catalogue. The archived version and prior activity will remain available."}</p>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void apply(String(new FormData(event.currentTarget).get("reason") ?? "").trim());
      }}>
        <label className="field">{review.operation === "restore" ? "Restoration note" : "Reason for discarding"}
          <textarea name="reason" required minLength={6} maxLength={500} />
        </label>
        <div className="row wraprow ad-dialog-actions">
          <button className="btn outline" type="button" disabled={busy} onClick={() => setReview(null)}>Cancel</button>
          <button className="btn primary" disabled={busy}>{review.operation === "restore" ? "Restore draft" : "Discard draft"}</button>
        </div>
      </form>
      {reviewError && <p role="alert">{reviewError}</p>}
      {mfa && <RecentMfa onVerified={() => { setMfa(false); setReviewError(""); }} />}
    </WorkspaceDialog>}
  </div>;
}
