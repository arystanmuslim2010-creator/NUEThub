import { AdminRowActions } from "./AdminRowActions";
import { AdminCatalogFilters } from "./AdminCatalogFilters";
import type { CatalogFilters } from "../services/supabase/editorial";
import { PublicationReason } from "../components/PublicationReason";
import { publishContent } from "../services/supabase/publication";
import { useEffect, useRef, useState } from "react";
import { QuestionContent } from "../components/QuestionContent";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { btn, icon, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { contentFields, readSafeBlocks } from "../services/supabase/content";
import type { Json } from "../services/supabase/database";
import { getBankTaxonomy } from "../services/supabase/practice";
import { applyWordReview, commitWordImport, getEditorialWord, listEditorialWords, parseWordImport,
  previewWord, reviewEditorialWord, saveEditorialWord, stageWordImport, wordImportColumns } from "../services/supabase/vocabularyEditorial";

type Entry = Awaited<ReturnType<typeof listEditorialWords>>["items"][number];
type EditorialWord = Awaited<ReturnType<typeof getEditorialWord>>;
type Panel = "edit" | "preview" | "publish" | "archive" | "import";
const textBlocks = (text: string) => [{ type: "text", data: text }];
const emptyContext = (): Json => ({ prompt_blocks: [], explanation: [], key: "", options: Array.from({ length: 4 },
  () => ({ id: crypto.randomUUID(), blocks: [] })) });
const plainText = (value: Json) => readOptional(value).filter((block) => block.type === "text").map((block) => block.data).join("\n");
function readOptional(value: Json) { return value == null ? [] : readSafeBlocks(value, true); }

function ContextField({ label, value, multiline, onChange }: {
  label: string; value: Json; multiline?: boolean; onChange: (blocks: Json) => void;
}) {
  const [initial] = useState(() => readOptional(value));
  const rich = initial.length > 1 || initial.some((block) => block.type !== "text");
  if (rich) return <label className="field">{label} (JSON blocks)
    <textarea defaultValue={JSON.stringify(initial, null, 2)} required onChange={(event) => {
      const field = event.currentTarget;
      try {
        const blocks = readSafeBlocks(JSON.parse(field.value));
        if (blocks.some((block) => block.type === "image")) throw new Error("Images are not available for Vocabulary.");
        field.setCustomValidity("");
        onChange(blocks);
      } catch { field.setCustomValidity("Use valid text, math or table blocks."); }
    }} />
  </label>;
  const defaultValue = initial[0]?.type === "text" ? initial[0].data : "";
  return <label className="field">{label}
    {multiline ? <textarea defaultValue={defaultValue} required onChange={(event) => onChange(textBlocks(event.target.value))} /> :
      <input defaultValue={defaultValue} required onChange={(event) => onChange(textBlocks(event.target.value))} />}
  </label>;
}

export function StaffVocabulary({ publisher, initialDraft }: { publisher: boolean; initialDraft?: string }) {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof listEditorialWords>>>(null);
  const [filters, setFilters] = useState<CatalogFilters>({});
  const [cursor, setCursor] = useState<string>(null);
  const [taxonomy, setTaxonomy] = useState<Awaited<ReturnType<typeof getBankTaxonomy>>>(null);
  const [record, setRecord] = useState<EditorialWord>(null);
  const [entry, setEntry] = useState<Entry>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [review, setReview] = useState<Awaited<ReturnType<typeof reviewEditorialWord>>>(null);
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof stageWordImport>>>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [mfa, setMfa] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const request = useRef<{ payload: string; id: string }>(null);

  useEffect(() => {
    if (!initialDraft) return;
    const operation = new AbortController();
    getEditorialWord(initialDraft, operation.signal).then((word) => {
      if (operation.signal.aborted) return;
      setRecord(word);
      setPanel("edit");
    }).catch((cause) => {
      if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : "Draft could not be loaded.");
    });
    return () => operation.abort();
  }, [initialDraft]);

  useEffect(() => {
    const operation = new AbortController();
    Promise.all([listEditorialWords(cursor ?? undefined, operation.signal, filters), getBankTaxonomy(operation.signal)])
      .then(([words, terms]) => { if (!operation.signal.aborted) { setCatalog(words); setTaxonomy(terms); } })
      .catch((cause) => { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : "Words could not be loaded."); });
    return () => operation.abort();
  }, [cursor, reload, filters]);

  function id(payload: unknown) {
    const normalized = JSON.stringify(payload);
    if (request.current?.payload !== normalized) request.current = { payload: normalized, id: crypto.randomUUID() };
    return request.current.id;
  }
  function run(context: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setNotice("");
    void context().catch((cause) => {
      if (cause instanceof ApiError && cause.requiresAuthenticator) setMfa(true);
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
    }).finally(() => { pending.current = false; setBusy(false); });
  }
  function exit() {
    setPanel(null); setMfa(false); setReview(null); setBatch(null); setDirty(false); setError(""); request.current = null;
  }
  function close() {
    if (!dirty || window.confirm("Discard unsaved changes?")) exit();
  }
  function done(message: string) {
    exit(); setNotice(message); setReload((value) => value + 1);
  }
  function open(next: Panel, word?: Entry) {
    setEntry(word ?? null); setRecord(null); setReview(null); setError(""); setNotice("");
    if (word && (next === "edit" || next === "preview")) run(async () => {
      setRecord(await getEditorialWord(word.id)); setPanel(next);
    });
    else setPanel(next);
  }

  return <>
    <div className="ad-catalog">
      <div className="ad-head row between wraprow">
        <h2>Word library</h2>
        <div className="row wraprow">
          {btn("Import words", () => open("import"), "outline", { disabled: busy })}
          {btn(<>Add word {icon("plus", 14)}</>, () => open("edit"), "primary", { disabled: busy })}
        </div>
      </div>
      <AdminCatalogFilters label="Search words" topics={taxonomy?.topics} total={catalog?.total}
        onSearch={(criteria) => { setCatalog(null); setCursor(null); setFilters(criteria); setError(""); }} />
      {!panel && error && <p role="alert">{error} {btn("Retry", () => { setError(""); setReload((n) => n + 1); }, "outline smallbtn")}</p>}
      {!panel && notice && <p role="status">{notice}</p>}
      {!catalog ? <p role="status">Loading words…</p> : !catalog.items.length ? <p className="muted">No words on this page.</p> :
        <div className="tablewrap ad-list"><table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">Word</th><th scope="col">Topic / access</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody role="rowgroup">{catalog.items.map((word) => <tr role="row" key={word.id}>
            <td><b>{word.term}</b><small className="ad-version">{word.definition}</small></td>
            <td>{word.topic ?? "—"}<small className="ad-version">{word.level} · {word.access}</small></td>
            <td>{tag(word.status === "published" ? "Published" : word.status === "archived" ? "Archived" : "Draft",
              word.status === "published" ? "good" : "warn")}<small className="ad-version">{word.draft ? "Draft" : "Version"} {word.version}</small></td>
            <td><AdminRowActions>
              {btn("Edit", () => open("edit", word), "outline smallbtn", { disabled: busy })}
              {btn("Preview", () => open("preview", word), "outline smallbtn", { disabled: busy })}
              {publisher && word.draft && btn("Publish", () => open("publish", word), "primary smallbtn", { disabled: busy })}
              {publisher && word.status === "published" &&
                btn("Archive", () => open("archive", word), "danger smallbtn", { disabled: busy })}
            </AdminRowActions></td>
          </tr>)}</tbody>
        </table></div>}
      <div className="row wraprow">
        {cursor && btn("First page", () => setCursor(null), "outline smallbtn")}
        {catalog?.next && btn("Next page", () => setCursor(catalog.next), "outline smallbtn")}
      </div>
    </div>
    {panel && <WorkspaceDialog title={panel === "edit" ? record ? "Edit vocabulary word" : "New vocabulary word" :
      panel === "preview" ? "Staff vocabulary preview" : panel === "import" ? "Import vocabulary" :
        panel === "publish" ? "Publish vocabulary word" : "Archive vocabulary word"}
      className={panel === "edit" ? "ad-editor-dialog" : undefined} onClose={close} busy={busy}>
      {panel === "edit" && <WordForm draft={record?.draft} topics={taxonomy?.topics ?? []} busy={busy}
        onDirty={() => setDirty(true)} onSave={(draft) => run(async () => {
          await saveEditorialWord(draft, record?.revision ?? 0, id(["save", record?.id, record?.revision, draft]), record?.id);
          done("Vocabulary draft saved.");
        })} />}
      {panel === "preview" && record && <div className="stack">
        <p className="muted">Staff preview · no learner progress is recorded</p>
        <h3>{String(record.draft.term)}</h3>
        <p>{String(record.draft.translation)} · {String(record.draft.definition)}</p>
        <QuestionContent blocks={readOptional(record.draft.examples)} />
        {previewWord(record.draft).map((context, index) => <div className="card" key={index}>
          <QuestionContent blocks={context.prompt} />
          {context.options.map((option) => <div key={option.id}>
            {option.id === context.id && tag("Correct", "good")}<QuestionContent blocks={option.blocks} />
          </div>)}
          <QuestionContent blocks={context.explanation} />
        </div>)}
      </div>}
      {(panel === "publish" || panel === "archive") && <>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
          if (panel === "publish") {
            const args = { kind: "word", entity_id: entry.id, expected_revision: entry.revision, reason: reason || undefined };
            run(async () => { await publishContent({ ...args, request_id: id(args) }); done("Word published."); });
          } else run(async () => setReview(await reviewEditorialWord(entry.id, entry.revision, panel, reason)));
        }}>
          <p>{entry.term}</p>
          {panel === "publish" ? <PublicationReason /> : <label className="field">Reason<textarea name="reason" minLength={6} maxLength={500} required onChange={() => setReview(null)} /></label>}
          {btn(panel === "publish" ? "Publish" : "Review change", undefined, panel === "publish" ? "primary" : "outline", { type: "submit", disabled: busy })}
        </form>
        {review && <div className="stack">
          <p>{String(review.manifest.term)} · version {String(review.manifest.version)} · {String(review.manifest.access)}</p>
          {btn(panel === "publish" ? "Confirm publish" : "Confirm archive", () => run(async () => {
            await applyWordReview(review.id, review.hash, id([panel, review.id]));
            done(panel === "publish" ? "Word published." : "Word archived.");
          }), panel === "publish" ? "primary" : "danger", { disabled: busy })}
        </div>}
      </>}
      {panel === "import" && <>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const file = new FormData(event.currentTarget).get("file");
          if (!(file instanceof File)) return;
          run(async () => {
            const rows = await parseWordImport(file);
            setBatch(await stageWordImport(rows, id(rows)));
          });
        }}>
          <label className="field">CSV or JSON file<input name="file" type="file" accept=".csv,.json" required onChange={() => setBatch(null)} /></label>
          <details><summary>Import format</summary>
            <p className="small muted">CSV columns and JSON fields: {wordImportColumns.join(", ")}.</p>
            <p className="small muted">Examples and contexts use JSON. Each context contains prompt_blocks, options with UUID id and blocks, key, and explanation.
              Include a source, license and rights_confirmed for each word. Imports create drafts.</p>
          </details>
          {btn("Preview import", undefined, "outline", { type: "submit", disabled: busy })}
        </form>
        {batch && <div className="stack">
          <p role="status">{batch.valid ? batch.rows.length + " validated rows" : "Resolve the row errors before creating drafts."}</p>
          {batch.rows.filter((row) => row.errors.length).map((row) =>
            <p key={row.number}>Row {row.number} · {row.errors.map((code) => code.replaceAll("_", " ").toLowerCase()).join(", ")}</p>)}
          {btn("Create word drafts", () => run(async () => {
            await commitWordImport(batch.id, batch.hash, id(["import", batch.id]));
            done("Word drafts imported.");
          }), "primary", { disabled: busy || !batch.valid })}
        </div>}
      </>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {mfa && <RecentMfa onVerified={() => { setMfa(false); setError(""); setNotice("Verification complete. Review the change again."); }} />}
      {btn("Close", close, "outline", { disabled: busy })}
    </WorkspaceDialog>}
  </>;
}

function WordForm({ draft = {}, topics, busy, onDirty, onSave }: {
  draft?: Record<string, Json>; topics: { id: string; title: string }[]; busy: boolean;
  onDirty: () => void; onSave: (draft: Json) => void;
}) {
  const [contexts, setContexts] = useState<Json[]>(() => Array.isArray(draft.contexts) ? draft.contexts : [emptyContext()]);
  function update(index: number, next: Json) {
    onDirty(); setContexts((previous) => previous.map((current, position) => position === index ? next : current));
  }
  const fields = [
    ["term", "Word", 100], ["translation", "Translation", 500], ["definition", "Definition", 1000],
    ["source", "Source", 500], ["license", "License", 200],
  ] as const;
  return <form className="ad-editor-layout" onChange={onDirty} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const examples = String(data.get("examples")).split("\n").map((line) => line.trim()).filter(Boolean)
      .map((line) => ({ type: "text", data: line }));
    onSave({ ...Object.fromEntries(fields.map(([key]) => [key, String(data.get(key)).trim()])), examples,
      level: String(data.get("level")), access_tier: String(data.get("access")), topic_id: String(data.get("topic")) || null,
      rights_confirmed: data.has("rights"), contexts });
  }}>
    <section className="ad-surface ad-question-content stack">
    <h3>Flashcard</h3>
    {fields.slice(0,3).map(([key, label, max]) => <label className="field" key={key}>{label}
      <input name={key} defaultValue={String(draft[key] ?? "")} maxLength={max} required />
    </label>)}
    <label className="field">Examples<textarea name="examples" defaultValue={plainText(draft.examples)} required /></label>
    <h3>Context practice</h3>
    {contexts.map((value, index) => {
      const context = contentFields(value);
      const options = Array.isArray(context.options) ? context.options.map(contentFields) : [];
      const patch = (key: string, value: Json) => update(index, { ...context, [key]: value });
      return <fieldset className="ad-context stack" key={String(options[0]?.id ?? index)}>
        <legend>Context {index + 1}</legend>
        <ContextField label="Prompt" value={context.prompt_blocks} onChange={(blocks) => patch("prompt_blocks", blocks)} />
        {options.map((option, position) => <ContextField key={String(option.id)} label={"Option " + (position + 1)} value={option.blocks}
          onChange={(blocks) => patch("options",
            options.map((choice, number) => number === position ? { ...choice, blocks } : choice))} />)}
        <label className="field">Correct option<select value={String(context.key)} required onChange={(event) => patch("key", event.target.value)}>
          <option value="">Choose an option</option>
          {options.map((option, position) => <option value={String(option.id)} key={String(option.id)}>Option {position + 1}</option>)}
        </select></label>
        <ContextField label="Explanation" value={context.explanation} multiline onChange={(blocks) => patch("explanation", blocks)} />
        {contexts.length > 1 && btn("Remove context", () => { onDirty(); setContexts((items) => items.filter((_, i) => i !== index)); }, "outline smallbtn", { type: "button" })}
      </fieldset>;
    })}
    {contexts.length < 5 && btn("Add context", () => { onDirty(); setContexts((items) => [...items, emptyContext()]); }, "outline", { type: "button" })}
    {btn("Save draft", undefined, "primary", { type: "submit", disabled: busy })}
    </section>
    <aside className="ad-inspector stack">
    <div className="ad-surface stack">
      <h3>Classification</h3>
      <label className="field">Level<select name="level" defaultValue={String(draft.level ?? "medium")}>
        <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
      </select></label>
      <label className="field">Access<select name="access" defaultValue={String(draft.access_tier ?? "premium")}>
        <option value="free">Free</option><option value="premium">Premium</option>
      </select></label>
    <label className="field">Topic<select name="topic" defaultValue={String(draft.topic_id ?? "")}>
      <option value="">Unclassified</option>
      {draft.topic_id && !topics.some((topic) => topic.id === draft.topic_id) &&
        <option value={String(draft.topic_id)}>Existing topic</option>}
      {topics.map((topic) => <option value={topic.id} key={topic.id}>{topic.title}</option>)}
    </select></label>
    </div>
    <div className="ad-surface stack"><h3>Source &amp; permissions</h3>
    {fields.slice(3).map(([key, label, max]) => <label className="field" key={key}>{label}
      <input name={key} defaultValue={String(draft[key] ?? "")} maxLength={max} required />
    </label>)}
    <label><input type="checkbox" name="rights" defaultChecked={draft.rights_confirmed === true} /> Rights confirmed for publication</label>
    </div>
    </aside>
  </form>;
}
