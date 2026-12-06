import { AdminRowActions } from "./AdminRowActions";
import { PublicationReason } from "../components/PublicationReason";
import { publishContent } from "../services/supabase/publication";
import { useEffect, useMemo, useRef, useState } from "react";
import { OrderedSelection } from "../components/OrderedSelection";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { btn, icon, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { getEditorialQuestions, getEditorialTaxonomy, type EditorialQuestion,
  type QuestionScope } from "../services/supabase/editorial";
import { getEditorialPaths, saveEditorialPath,
  saveEditorialStage, type EditorialPath, type EditorialStage } from "../services/supabase/path";
import { StaffBankWorkspace } from "./StaffBankWorkspace";

type Panel = "path" | "stage" | "edit" | "publish";
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The operation failed.";

export function StaffPathWorkspace({ publisher, initialDraft, initialPath }: {
  publisher: boolean; initialDraft?: string; initialPath?: string;
}) {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof getEditorialPaths>>>(null);
  const [subjects, setSubjects] = useState<Awaited<ReturnType<typeof getEditorialTaxonomy>>["subjects"]>([]);
  const [pathId, setPathId] = useState<string>(initialPath ?? null);
  const [catalogRows, setCatalogRows] = useState<{ route: EditorialPath; stage: EditorialStage }[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [stageSearch, setStageSearch] = useState("");
  const [stageStatus, setStageStatus] = useState("");
  const [stageSubject, setStageSubject] = useState("");
  const [stageAccess, setStageAccess] = useState("");
  const [questionStage, setQuestionStage] = useState<string>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [edited, setEdited] = useState<EditorialStage>(null);
  const [questionRows, setQuestionRows] = useState<EditorialQuestion[]>([]);
  const [ordered, setOrdered] = useState<string[]>([]);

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
  const openedInitialDraft = useRef(false);

  useEffect(() => {
    const operation = new AbortController();
    setLoading(true);
    Promise.all([getEditorialTaxonomy(operation.signal), getEditorialPaths(pathId ?? undefined, operation.signal)])
      .then(([taxonomy, data]) => {
        if (operation.signal.aborted) return;
        setSubjects(taxonomy.subjects);
        setCatalog(data);
        setPathId((current) => current ?? data.paths[0]?.id ?? null);
        if (initialDraft && pathId === initialPath && !openedInitialDraft.current) {
          openedInitialDraft.current = true;
          const stage = data.stages.find((item) => item.id === initialDraft);
          if (stage) run(() => openStage(stage));
          else setError(message(new ApiError("NOT_FOUND")));
        }
      }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  }, [pathId, reload, initialDraft, initialPath]);

  useEffect(() => {
    const operation = new AbortController();
    setCatalogLoading(true);
    getEditorialPaths(undefined, operation.signal).then(({ paths }) => Promise.all(paths
      .filter((entry) => entry.status !== "archived")
      .map(async (route) => {
        const { stages } = await getEditorialPaths(route.id, operation.signal);
        return stages.filter((stage) => stage.status !== "archived").map((stage) => ({ route, stage }));
      }))).then((rows) => { if (!operation.signal.aborted) setCatalogRows(rows.flat()); })
      .catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setCatalogLoading(false); });
    return () => operation.abort();
  }, [reload]);

  function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    void operation().catch((cause) => {
      if (cause instanceof ApiError && cause.requiresAuthenticator) setMfa(true);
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
  const query = stageSearch.trim().toLowerCase();
  const visibleStages = catalogRows.filter(({ route, stage }) =>
    (!query || [stage.title, route.title].some((value) => value.toLowerCase().includes(query))) &&
    (!stageStatus || stage.status === stageStatus) && (!stageSubject || route.subjectId === stageSubject) &&
    (!stageAccess || stage.tier === stageAccess));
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
      <div className="ad-catalog stack">
        <div className="ad-head row between wraprow">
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
        <div className="ad-catalog-filters">
          <input type="search" aria-label="Search stages" placeholder="Search stages" value={stageSearch}
            onChange={(event) => setStageSearch(event.target.value)} />
          <select aria-label="Status" value={stageStatus} onChange={(event) => setStageStatus(event.target.value)}>
            <option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option></select>
          <select aria-label="Subject" value={stageSubject} onChange={(event) => setStageSubject(event.target.value)}>
            <option value="">All subjects</option>{subjects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select>
          <select aria-label="Access" value={stageAccess} onChange={(event) => setStageAccess(event.target.value)}>
            <option value="">Any access</option><option value="free">Free</option><option value="premium">Premium</option></select>
          {!catalogLoading && <span className="small muted" role="status">{visibleStages.length} stages</span>}
        </div>
        {!panel && status}
        {catalogLoading ? <p role="status">Loading stages…</p> : visibleStages.length === 0 ? <p className="empty">No stages to display.</p> :
          <div className="tablewrap ad-list"><table role="table">
            <thead role="rowgroup"><tr role="row"><th scope="col">Stage</th><th scope="col">Threshold / questions</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody role="rowgroup">{visibleStages.map(({ route, stage }) => <tr role="row" key={stage.id}>
              <td><b>{stage.title}</b><small className="ad-version">{route.title} · {stage.tier}</small></td>
              <td>{stage.thresholdBp / 100}%<small className="ad-version">{stage.questionIds.length} questions</small></td>
              <td>{tag(stage.status)}<small className="ad-version">{stage.draft ? "Draft" : "Version"} {stage.version}
                {route.published.includes(stage.id) && " · Stage " + (route.published.indexOf(stage.id) + 1)}</small></td>
              <td><AdminRowActions>
                {btn("Edit", () => { setPathId(route.id); run(() => openStage(stage)); }, "outline smallbtn", { disabled: busy })}
                {btn("Questions", () => { setPathId(route.id); setQuestionStage(stage.id); }, "outline smallbtn", { disabled: busy })}
              </AdminRowActions></td>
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
      {(panel === "stage" || panel === "edit") && <WorkspaceDialog title={panel === "stage" ? "Create stage" : "Edit stage"}
        className="ad-editor-dialog" busy={busy} onClose={close}>
        <form className="ad-editor-layout" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const draft = { title: String(fields.get("title")).trim(), description: String(fields.get("description")).trim(),
            thresholdBp: Math.round(Number(fields.get("threshold")) * 100), tier: String(fields.get("access")),
            questionIds: panel === "edit" ? ordered : [] };
          run(async () => {
            await saveEditorialStage(path.id, draft, operationId(draft), panel === "edit" ? edited : undefined);
            done("Stage draft saved.");
          });
        }}>
          <section className="ad-surface ad-question-content stack">
          <h3>Stage details</h3>
          <label className="field">Stage title<input name="title" defaultValue={panel === "edit" ? edited.title : ""} required maxLength={140} /></label>
          <label className="field">Description<textarea name="description" defaultValue={panel === "edit" ? edited.description : ""} maxLength={500} /></label>
          <div className="grid2">
          <label className="field">Passing score (%)<input name="threshold" type="number" min={0.01} max={100} step={0.01}
            defaultValue={panel === "edit" ? edited.thresholdBp / 100 : undefined} required /></label>
          <label className="field">Access<select name="access" defaultValue={panel === "edit" ? edited.tier : "free"}>
            <option value="free">Free eligible</option><option value="premium">Premium</option></select></label>
          </div>
          {panel === "edit" && <h3>Stage-owned questions</h3>}
          {panel === "edit" && <OrderedSelection label="Questions in order" items={[
            ...questionRows.map((row) => ({ id: row.id, title: "Question " + row.id.slice(0, 8) + " · " + row.difficulty })),
            ...edited.questionIds.filter((id) => !questionRows.some((row) => row.id === id))
              .map((id) => ({ id, title: "Unavailable question " + id.slice(0, 8) })),
          ]} selection={ordered} onChange={setOrdered} />}
          {panel === "stage" && <p className="muted small">Save the stage before creating questions in it.</p>}
          {status}{actions}
          </section>
          <aside className="ad-inspector"><div className="ad-revision"><h3>Path</h3>
            <strong>{path.title}</strong><p>{panel === "edit" ? ordered.length + " stage questions" : "New stage draft"}</p>
            <p>Published path versions and active learner sessions keep their existing question order.</p>
          </div></aside>
        </form>
      </WorkspaceDialog>}
      {panel === "publish" && <WorkspaceDialog title="Publish path" busy={busy} onClose={close}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim() || undefined;
          const args = { kind: "path", entity_id: path.id, expected_revision: path.revision, stage_ids: ordered, reason };
          run(async () => { await publishContent({ ...args, request_id: operationId(args) }); done("Path published."); });
        }}>
          <OrderedSelection label="Stages in order" items={stageLabels} selection={ordered} onChange={setOrdered} />
          <PublicationReason />
          {btn("Publish", undefined, "primary", { type: "submit", disabled: busy || !ordered.length })}
        </form>
        {status}<div>{btn("Cancel", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
    </div>
  );
}
