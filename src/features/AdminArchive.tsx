import { useEffect, useState } from "react";
import { rpc } from "../services/supabase/rpc";
import { contentFields } from "../services/supabase/content";
import { StaffBankWorkspace } from "./StaffBankWorkspace";

const families = [["bank", "Question Bank"], ["path", "Practice Path"], ["mocks", "Mock Tests"], ["vocab", "Vocabulary"]] as const;
type Family = typeof families[number][0];
type Item = { id: string; title: string; date: string; revision: number };

export function AdminArchive({ publisher }: { publisher: boolean }) {
  const [family, setFamily] = useState<Family>("bank");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string[]>([]);
  const [rows, setRows] = useState<Item[]>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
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
          typeof row.change_revision !== "number") throw new Error("Invalid archive record.");
        return { id: row.id, title: row.title, date: row.updated_at, revision: row.change_revision };
      }));
    }).catch((cause) => {
      if (!stop.signal.aborted) setError(cause instanceof Error ? cause.message : "Archive could not be loaded.");
    });
    return () => stop.abort();
  }, [family, query, after, attempt]);

  return <div className="admin-catalogue stack">
    <nav className="admin-queue-tabs" aria-label="Archived collections">
      {families.map(([id, label]) => <button className="btn outline" type="button" aria-pressed={family === id} key={id}
        onClick={() => { setFamily(id); setQuery(""); setCursor([]); }}>{label}</button>)}
    </nav>
    {family === "bank" ? <StaffBankWorkspace publisher={publisher} archive /> : <>
      <form key={family} className="row wraprow" onSubmit={(event) => {
        event.preventDefault();
        setCursor([]);
        setQuery(String(new FormData(event.currentTarget).get("search") ?? "").trim());
      }}>
        <label className="field">Search archived titles<input name="search" type="search" maxLength={100} /></label>
        <button className="btn outline">Search</button>
      </form>
      <p className="muted small">Restoration is unavailable for this collection.</p>
      {error ? <p role="alert">{error} <button className="btn outline smallbtn" onClick={() => setAttempt((n) => n + 1)}>Retry</button></p> :
        !rows ? <p role="status">Loading archive…</p> : !rows.length ? <p role="status">No archived entries match.</p> :
          <ul className="admin-archive-list">{rows.slice(0, 25).map((row) => <li key={row.id}>
            <div><strong>{row.title}</strong><small>{row.id}</small></div>
            <span>Revision {row.revision}</span>
            <time dateTime={row.date}>{new Date(row.date).toLocaleDateString()}</time>
          </li>)}</ul>}
      <div className="row between">
        {cursor.length > 0 && <button className="btn outline" onClick={() => setCursor((stack) => stack.slice(0,-1))}>Previous</button>}
        {rows?.length > 25 && <button className="btn outline" onClick={() => setCursor((stack) => [...stack, rows[24].id])}>Next</button>}
      </div>
    </>}
  </div>;
}
