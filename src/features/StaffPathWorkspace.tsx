import { useEffect, useMemo, useRef, useState } from "react";
import { OrderedSelection } from "../components/OrderedSelection";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { btn, icon, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { getEditorialQuestions, getEditorialTaxonomy, type EditorialQuestion, type EditorialReview,
  type QuestionScope } from "../services/supabase/editorial";
import { getEditorialPaths, publishEditorialPath, reviewEditorialPath, saveEditorialPath,
  saveEditorialStage, type EditorialStage } from "../services/supabase/path";
import { StaffBankWorkspace } from "./StaffBankWorkspace";

type Panel = "path" | "stage" | "edit" | "publish";
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The operation failed.";

export function StaffPathWorkspace({ publisher }: { publisher: boolean }) {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof getEditorialPaths>>>(null);
  const [subjects, setSubjects] = useState<Awaited<ReturnType<typeof getEditorialTaxonomy>>["subjects"]>([]);
  const [pathId, setPathId] = useState<string>(null);
  const [questionStage, setQuestionStage] = useState<string>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [edited, setEdited] = useState<EditorialStage>(null);
  const [questionRows, setQuestionRows] = useState<EditorialQuestion[]>([]);
  const [ordered, setOrdered] = useState<string[]>([]);
  const [review, setReview] = useState<EditorialReview>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mfa, setMfa] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const cachedRequest = useRef<{ key: string; id: string }>(null);
  const scope = useMemo<QuestionScope>(() => ({ owner_kind: "stage", stage_id: questionStage }), [questionStage]);
  const path = catalog?.paths.find((item) => item.id === pathId);

  useEffect(() => {
    const operation = new AbortController();
    setLoading(true);
    Promise.all([getEditorialTaxonomy(operation.signal), getEditorialPaths(pathId ?? undefined, operation.signal)])
      .then(([taxonomy, data]) => {
        if (operation.signal.aborted) return;
        setSubjects(taxonomy.subjects);
        setCatalog(data);
        setPathId((current) => current ?? data.paths[0]?.id ?? null);
      }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  }, [pathId, reload]);

  function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    void operation().catch((cause) => {
      if (cause instanceof ApiError && cause.code === "MFA_REQUIRED") setMfa(true);
      setError(message(cause));
    }).finally(() => { pending.current = false; setBusy(false); });
  }

  function operationId(inputs: unknown) {
    const key = JSON.stringify(inputs);
    if (cachedRequest.current?.key !== key) cachedRequest.current = { key, id: crypto.randomUUID() };
    return cachedRequest.current.id;
  }

  function open(kind: Panel) {
    setError("");
    setNotice("");
    setMfa(false);
    setReview(null);
    setPanel(kind);
    cachedRequest.current = null;
  }

  function done(notice: string) {
    setPanel(null);
    setNotice(notice);
    setReload((key) => key + 1);
  }

  async function openStage(stage: EditorialStage) {
    let next: string | null = null;
    const rows: EditorialQuestion[] = [];
    do {
      const page = await getEditorialQuestions({ owner_kind: "stage", stage_id: stage.id }, false, next ?? undefined);
      rows.push(...page.items.filter((item) => item.status === "published"));
      next = page.next;
    } while (next && rows.length < 100);
    setQuestionRows(rows);
    setEdited(stage);
    setOrdered(stage.questionIds);
    open("edit");
  }

  if (questionStage) return <div className="stack">
    <div>{btn("Back to stages", () => { setQuestionStage(null); setReload((key) => key + 1); }, "outline")}</div>
    <StaffBankWorkspace key={questionStage} publisher={publisher} scope={scope} subjectId={path?.subjectId} />
  </div>;

  const stages = catalog?.stages ?? [];
  const stageLabels = stages.map((stage) => ({ id: stage.id, title: stage.title }));
  const allowedSubjects = subjects.filter((subject) => subject.active &&
    !catalog?.paths.some((candidate) => candidate.subjectId === subject.id && candidate.status !== "archived"));
  const status = <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {mfa && <RecentMfa onVerified={() => { setMfa(false); setError(""); setNotice("Verification complete. Repeat the requested action."); }} />}</>;
  const close = () => { setPanel(null); setError(""); setMfa(false); };
  const actions = <div className="row between">
    {btn("Cancel", close, "outline", { type: "button", disabled: busy })}
    {btn("Save draft", undefined, "primary", { type: "submit", disabled: busy })}
  </div>;

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row between wraprow">
          <div className="row wraprow">
            {(catalog?.paths ?? []).map((item) => (
              <button key={item.id} className={"btn smallbtn " + (item.id === pathId ? "primary" : "outline")}
                onClick={() => setPathId(item.id)} disabled={busy}>{item.title}</button>
            ))}
          </div>
          {btn("New path", () => open("path"), "outline smallbtn", { disabled: busy || loading || allowedSubjects.length === 0 })}
        </div>
        {path && <div className="row between wraprow"><h2>{path.title} {tag(path.status)}</h2>
          <div className="row wraprow">
            {btn(<>New stage {icon("plus", 14)}</>, () => open("stage"), "primary smallbtn", { disabled: busy || loading })}
            {publisher && btn("Review stage order", () => {
              setOrdered(path.published.length ? path.published : stages.filter((stage) => stage.status !== "archived").map((stage) => stage.id));
              open("publish");
            }, "outline smallbtn", { disabled: busy || loading || stages.length === 0 })}
          </div>
        </div>}
        <div className="line" />
        {!panel && status}
        {loading ? <p role="status">Loading stages…</p> : stages.length === 0 ? <p className="empty">No stages to display.</p> :
          <div className="tablewrap"><table>
            <thead><tr><th>Stage</th><th>Passing score</th><th>Questions</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{stages.map((stage) => <tr key={stage.id}>
              <td>{stage.title}</td><td>{stage.thresholdBp / 100}%</td><td>{stage.questionIds.length}</td><td>{tag(stage.status)}</td>
              <td><div className="row wraprow">
                {btn("Edit", () => run(() => openStage(stage)), "outline smallbtn", { disabled: busy })}
                {btn("Questions", () => setQuestionStage(stage.id), "outline smallbtn", { disabled: busy || stage.status === "archived" })}
              </div></td>
            </tr>)}</tbody>
          </table></div>}
      </div>
      {panel === "path" && <WorkspaceDialog title="Create practice path" busy={busy} onClose={close}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const asked = [String(fields.get("subject")), String(fields.get("title")).trim()] as const;
          run(async () => { setPathId(await saveEditorialPath(...asked, operationId(asked))); done("Path draft created."); });
        }}>
          <label className="field">Subject<select name="subject" required>{allowedSubjects.map((subject) =>
            <option key={subject.id} value={subject.id}>{subject.title}</option>)}</select></label>
          <label className="field">Path title<input name="title" required maxLength={140} /></label>
          {status}{actions}
        </form>
      </WorkspaceDialog>}
      {(panel === "stage" || panel === "edit") && <WorkspaceDialog title={panel === "stage" ? "Create stage" : "Edit stage"} busy={busy} onClose={close}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const draft = { title: String(fields.get("title")).trim(), description: String(fields.get("description")).trim(),
            thresholdBp: Number(fields.get("threshold")), tier: String(fields.get("access")), questionIds: panel === "edit" ? ordered : [] };
          run(async () => {
            await saveEditorialStage(path.id, draft, operationId(draft), panel === "edit" ? edited : undefined);
            done("Stage draft saved.");
          });
        }}>
          <label className="field">Stage title<input name="title" defaultValue={panel === "edit" ? edited.title : ""} required maxLength={140} /></label>
          <label className="field">Description<textarea name="description" defaultValue={panel === "edit" ? edited.description : ""} maxLength={500} /></label>
          <label className="field">Passing threshold (bps)<input name="threshold" type="number" min={1} max={10000} step={1}
            defaultValue={panel === "edit" ? edited.thresholdBp : undefined} required /></label>
          <label className="field">Access<select name="access" defaultValue={panel === "edit" ? edited.tier : "free"}>
            <option value="free">Free eligible</option><option value="premium">Premium</option></select></label>
          {panel === "edit" && <OrderedSelection label="Questions in order" items={[
            ...questionRows.map((row) => ({ id: row.id, title: "Question " + row.id.slice(0, 8) + " · " + row.difficulty })),
            ...edited.questionIds.filter((id) => !questionRows.some((row) => row.id === id))
              .map((id) => ({ id, title: "Unavailable question " + id.slice(0, 8) })),
          ]} selection={ordered} onChange={setOrdered} />}
          {panel === "stage" && <p className="muted small">Save the stage before creating questions in it.</p>}
          {status}{actions}
        </form>
      </WorkspaceDialog>}
      {panel === "publish" && <WorkspaceDialog title="Review path publication" busy={busy} onClose={close}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get("reason")).trim();
          run(async () => setReview(await reviewEditorialPath(path, ordered, reason)));
        }}>
          <OrderedSelection label="Stages in order" items={stageLabels} selection={ordered}
            onChange={(items) => { setOrdered(items); setReview(null); }} />
          <label className="field">Reason<textarea name="reason" required minLength={6} maxLength={500} onChange={() => setReview(null)} /></label>
          {btn("Prepare review", undefined, "outline", { type: "submit", disabled: busy || !ordered.length })}
        </form>
        {review && <div className="stack">
          {review.findings.map((finding) => <p role="status" key={finding}>{finding.replace("INVALID_STAGE:", "Incomplete stage ")}</p>)}
          {review.id && <>
            <p>{ordered.length} stages in the published path. Existing completions are retained.</p>
            {Array.isArray(review.manifest.removed_stage_ids) && review.manifest.removed_stage_ids.length > 0 &&
              <p>{review.manifest.removed_stage_ids.length} stages will be archived from this path.</p>}
            {btn("Publish path", () => run(async () => {
              await publishEditorialPath(path, review, operationId(review.id)); done("Path published.");
            }), "primary", { disabled: busy })}
          </>}
        </div>}
        {status}<div>{btn("Cancel", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
    </div>
  );
}
