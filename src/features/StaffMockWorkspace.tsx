import { AdminRowActions } from "./AdminRowActions";
import { AdminCatalogFilters } from "./AdminCatalogFilters";
import type { CatalogFilters } from "../services/supabase/editorial";
import { PublicationReason } from "../components/PublicationReason";
import { publishContent } from "../services/supabase/publication";
import { useEffect,useMemo,useRef,useState } from "react";
import { OrderedSelection } from "../components/OrderedSelection";
import { QuestionContent } from "../components/QuestionContent";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { bar,btn,icon,tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { parseMockSections,questionImportColumns } from "../services/questionImport";
import { questionProvenance } from "../services/questionProvenance";
import { staffQuestionAssetUrl } from "../services/supabase/content";
import { getEditorialDraft,getEditorialQuestions,getEditorialTaxonomy,type EditorialQuestion,type EditorialReview,
  type QuestionScope } from "../services/supabase/editorial";
import { applyMockReview,commitMockImport,getEditorialMock,listEditorialMocks,previewMockImport,reviewEditorialMock,
  saveEditorialMock,type EditorialMock,type MockDraft } from "../services/supabase/mockEditorial";
import { StaffBankWorkspace } from "./StaffBankWorkspace";
import { QuestionProvenance } from "./QuestionProvenance";

type Panel = "create" | "edit" | "publish" | "archive" | "preview" | "import";
type Section = EditorialMock["sections"][number];
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The operation failed.";
const sectionTitles = { math: "Mathematics",ctps: "Critical Thinking & Problem Solving" };

export function StaffMockWorkspace({ publisher, initialDraft }: { publisher: boolean; initialDraft?: string }) {
  const [catalog,setCatalog] = useState<Awaited<ReturnType<typeof listEditorialMocks>>>(null);
  const [formats,setFormats] = useState<Awaited<ReturnType<typeof getEditorialTaxonomy>>["formats"]>([]);
  const [paper,setPaper] = useState<EditorialMock>(null);
  const [pinned,setPinned] = useState<Partial<Record<Section["code"],string[]>>>({});
  const [questions,setQuestions] = useState<EditorialQuestion[]>([]);
  const [selectedSection,setSelectedSection] = useState<Section["code"]>(null);
  const [editorSection,setEditorSection] = useState<Section["code"]>(null);
  const [panel,setPanel] = useState<Panel>(null);
  const [review,setReview] = useState<EditorialReview>(null);
  const [inputReview,setInputReview] = useState<Awaited<ReturnType<typeof previewMockImport>>>(null);
  const [preview,setPreview] = useState<Awaited<ReturnType<typeof getEditorialDraft>>>(null);
  const [cursor,setCursor] = useState<string>(null);
  const [filters,setFilters] = useState<CatalogFilters>({});
  const [reload,setReload] = useState(0);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [mfa,setMfa] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const lock = useRef(false);
  const savedRequest = useRef<{ key: string; id: string }>(null);
  const openedInitialDraft = useRef(false);
  const activeEditorSection = paper?.sections.some(({ code }) => code === editorSection) ? editorSection : paper?.sections[0]?.code;
  const scope = useMemo<QuestionScope>(() => ({ owner_kind: "mock",mock_paper_id: paper?.id,mock_section_code: selectedSection }),
    [paper?.id,selectedSection]);

  useEffect(() => {
    const operation = new AbortController();
    setLoading(true);
    Promise.all([listEditorialMocks(cursor ?? undefined,operation.signal,filters),getEditorialTaxonomy(operation.signal)])
      .then(([papers,taxonomy]) => {
        if (!operation.signal.aborted) { setCatalog(papers);setFormats(taxonomy.formats.filter(({ status }) => status === "published")); }
      }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  },[cursor,reload,filters]);

  function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    void operation().catch((cause) => {
      if (cause instanceof ApiError && cause.requiresAuthenticator) setMfa(true);
      setError(message(cause));
    }).finally(() => { lock.current = false;setBusy(false); });
  }
  function requestId(payload: unknown) {
    const key = JSON.stringify(payload);
    if (savedRequest.current?.key !== key) savedRequest.current = { key,id: crypto.randomUUID() };
    return savedRequest.current.id;
  }
  function show(pane: Panel) {
    setPanel(pane);
    setReview(null);
    setInputReview(null);
    setPreview(null);
    setMfa(false);
    setError("");
    setNotice("");
    savedRequest.current = null;
  }
  function close() { setPanel(null);setError("");setMfa(false); }
  function completed(text: string) { close();setNotice(text);setReload((key) => key+1); }

  function loadPaper(id: string,pane: Panel) {
    run(async () => {
      const selected = await getEditorialMock(id);
      let pageId: string | null = null;
      const records: EditorialQuestion[] = [];
      if (pane === "edit") {
        do {
          const page = await getEditorialQuestions({ owner_kind: "mock",mock_paper_id: id,mock_section_code: "math" },
            false,pageId ?? undefined);
          records.push(...page.items);
          pageId = page.next;
        } while (pageId);
      }
      setPaper(selected);
      setQuestions(records);
      setPinned(Object.fromEntries(selected.sections.map((section) => [section.code,section.items.map((item) => item.id)])));
      show(pane);
    });
  }
  useEffect(() => {
    if (!catalog || !initialDraft || openedInitialDraft.current) return;
    openedInitialDraft.current = true;
    loadPaper(initialDraft, "edit");
  }, [catalog, initialDraft]);
  const status = <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {mfa && <RecentMfa onVerified={() => { setMfa(false);setError("");setNotice("Verification complete. Repeat the requested action."); }} />}</>;
  const unavailable = loading || busy;
  if (selectedSection && paper) return <div className="stack">
    <div>{btn("Back to mock papers",() => { setSelectedSection(null);setReload((key) => key+1); },"outline")}</div>
    <h2>{paper.title} · {sectionTitles[selectedSection]}</h2>
    <StaffBankWorkspace key={paper.id+selectedSection} publisher={publisher} scope={scope} />
  </div>;

  return <>
    <div className="ad-catalog stack">
      <div className="ad-head row between wraprow"><h2>Mock builder</h2>
        {btn(<>New mock {icon("plus",14)}</>,() => { setPaper(null);show("create"); },"primary",{ disabled: unavailable || !formats.length })}</div>
      <AdminCatalogFilters label="Search mock papers" total={loading ? undefined : catalog?.total}
        onSearch={(criteria) => { setCursor(null); setFilters(criteria); setError(""); }} />
      {!panel && status}
      {loading ? <p role="status">Loading mock papers…</p> : !catalog?.items.length ? <p className="empty">No mock papers.</p> :
        <div className="tablewrap ad-list"><table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">Paper</th><th scope="col">Type / access</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody role="rowgroup">{catalog.items.map((row) => <tr role="row" key={row.id}>
            <td><b>{row.title}</b><small className="ad-version">{row.sections} sections · {row.questions} questions · {row.seconds / 60} min</small></td>
            <td>{row.kind === "full" ? "Full paper" : "Section test"}<small className="ad-version">{row.access}
              {row.preview && " · Free preview live"}</small></td>
            <td>{tag(row.status,row.status === "published" ? "good" : "warn")}
              <small className="ad-version">{row.draft ? "Draft" : "Version"} {row.version}</small></td>
            <td><AdminRowActions>
              {btn("Edit",() => loadPaper(row.id,"edit"),"outline smallbtn",{ disabled: unavailable })}
              {btn("Preview",() => loadPaper(row.id,"preview"),"outline smallbtn",{ disabled: unavailable })}
              {btn("Import paper",() => loadPaper(row.id,"import"),"outline smallbtn",{ disabled: unavailable || row.status === "archived" })}
              {publisher && btn("Publish",() => loadPaper(row.id,"publish"),"primary smallbtn",{ disabled: unavailable })}
              {publisher && row.status === "published" && btn("Review archive",() => loadPaper(row.id,"archive"),
                "danger smallbtn",{ disabled: unavailable })}
            </AdminRowActions></td>
          </tr>)}</tbody>
        </table></div>}
      <div className="row wraprow">
        {cursor && btn("First page",() => setCursor(null),"outline smallbtn",{ disabled: unavailable })}
        {catalog?.next && btn("Next page",() => setCursor(catalog.next),"outline smallbtn",{ disabled: unavailable })}
      </div>
    </div>
    {panel === "import" && <WorkspaceDialog title="Import complete mock paper" onClose={close} busy={busy}>
      <form className="stack" onChange={() => setInputReview(null)} onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const file = fields.get("file");
        if (!(file instanceof File)) return;
        run(async () => {
          const sections = await parseMockSections(file,paper.sections,questionProvenance(fields));
          setInputReview(await previewMockImport(paper,sections,requestId(sections)));
        });
      }}>
        <p className="muted">All sections are checked in the saved format order. Commit creates a new draft for this paper.</p>
        <label className="field">CSV or JSON file
          <input name="file" type="file" accept=".csv,.json" required onChange={() => setInputReview(null)} /></label>
        <QuestionProvenance batch />
        <details><summary>Import format</summary><p className="small muted">CSV columns: section_code, {questionImportColumns.join(", ")}.</p>
          <p className="small muted">JSON sections contain code, duration_seconds, and ordered rows with question_ref and draft.</p>
        </details>
        {btn("Preview import",undefined,"outline",{ type: "submit",disabled: busy })}
      </form>
      {inputReview && <div className="stack">
        {inputReview.sections.map((section) => <section key={section.code}>
          <h3>{sectionTitles[section.code]} · {section.questions.length} / {section.expected}</h3>
          {section.findings.map((finding) => <p role="status" key={finding}>{finding.replaceAll("_"," ")}</p>)}
          {section.questions.filter((row) => row.errors.length || row.warnings.length).map((row) =>
            <p key={row.index}>Row {row.index} · {[...row.errors,...row.warnings].map((finding) => finding.replaceAll("_"," ")).join(", ")}</p>)}
        </section>)}
        {btn("Create mock draft",() => run(async () => {
          await commitMockImport(inputReview,requestId(inputReview.id));completed("Mock draft imported.");
        }),"primary",{ disabled: busy || !inputReview.valid })}
      </div>}
      {status}<div>{btn("Close",close,"outline",{ disabled: busy })}</div>
    </WorkspaceDialog>}
    {(panel === "create" || panel === "edit") && <WorkspaceDialog title={paper ? "Edit mock paper" : "Create mock paper"}
      className="ad-editor-dialog" onClose={close} busy={busy}>
      <form className="ad-editor-layout" onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const draft: MockDraft = { kind: paper?.kind ?? String(fields.get("kind")),title: String(fields.get("title")).trim(),
          description: String(fields.get("description")).trim(),difficulty: String(fields.get("difficulty")),
          access_tier: String(fields.get("access")),preview_enabled: fields.get("preview") === "on",
          format_id: String(fields.get("format")),sections: paper ? { ...pinned } : {} };
        run(async () => { await saveEditorialMock(draft,requestId(draft),paper ?? undefined); completed("Mock draft saved."); });
      }}>
        <section className="ad-surface ad-question-content stack">
        <h3>Paper details</h3>
        {!paper && <label className="field">Kind<select name="kind">
          <option value="full">Full test</option><option value="math">Mathematics only</option>
          <option value="thinking">Critical Thinking &amp; Problem Solving</option>
        </select></label>}
        <label className="field">Title<input name="title" defaultValue={paper?.title} required maxLength={140} /></label>
        <label className="field">Description<textarea name="description" defaultValue={paper?.description} maxLength={1000} /></label>
        <label className="field">Exam format<select name="format" defaultValue={paper?.format} required>
          {formats.map((format) => <option key={format.id} value={format.id}>{format.title}</option>)}
        </select></label>
        <div className="grid2">
          <label className="field">Difficulty<select name="difficulty" defaultValue={paper?.level ?? "medium"}>
            <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
          <label className="field">Access<select name="access" defaultValue={paper?.access ?? "premium"}>
            <option value="free">Free eligible</option><option value="premium">Premium</option></select></label>
        </div>
        <label className="row"><input name="preview" type="checkbox" style={{ width: "auto" }} defaultChecked={paper?.preview} />
          Offer this paper as a lifetime Free preview</label>
        {paper && <nav className="admin-queue-tabs ad-tabs" aria-label="Paper sections">{paper.sections.map((section) =>
          <button type="button" key={section.code} aria-pressed={section.code === activeEditorSection}
            onClick={() => setEditorSection(section.code)}>{section.title}</button>)}</nav>}
        {paper?.sections.filter(({ code }) => code === activeEditorSection).map((section) => {
          const choices = questions.filter((question) => question.sectionCode === section.code);
          const selected = pinned[section.code] ?? [];
          return <div className="stack" key={section.code}>
            <div className="ad-builder-title"><h3>{section.title}</h3>
              {btn("Manage questions",() => { close();setSelectedSection(section.code); },"outline smallbtn",{ type: "button",disabled: busy })}</div>
            <p className="muted small">{selected.length} / {section.count} required · {section.duration / 60} min</p>
            {bar(Math.min(100, selected.length / section.count * 100))}
            <OrderedSelection label={section.title + " question order"} items={[
              ...choices.map((item) => ({ id: item.id,title: "Question " + item.id.slice(0,8) + " · " + item.status })),
              ...selected.filter((id) => !choices.some((item) => item.id === id))
                .map((id) => ({ id,title: "Unavailable question " + id.slice(0,8) })),
            ]} selection={selected} onChange={(items) => setPinned((prior) => ({ ...prior,[section.code]: items }))} />
          </div>;
        })}
        {!paper && <p className="muted small">Save the paper before creating or importing questions for its sections.</p>}
        {status}
        <div className="row between">{btn("Cancel",close,"outline",{ type: "button",disabled: busy })}
          {btn("Save draft",undefined,"primary",{ type: "submit",disabled: busy })}</div>
        </section>
        <aside className="ad-inspector"><div className="ad-revision"><h3>Revision</h3>
          <strong>{paper ? "Revision " + paper.revision : "New paper draft"}</strong>
          <p>Timed sections use their published format. Questions belong to this paper.</p>
        </div></aside>
      </form>
    </WorkspaceDialog>}
    {(panel === "publish" || panel === "archive") && <WorkspaceDialog title={panel === "publish" ? "Publish mock" : "Review mock archive"}
      onClose={close} busy={busy}>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
        if (panel === "publish") {
          const args = { kind: "mock", entity_id: paper.id, expected_revision: paper.revision, reason: reason || undefined };
          run(async () => { await publishContent({ ...args, request_id: requestId(args) }); completed("Mock published."); });
        } else run(async () => setReview(await reviewEditorialMock(paper,reason,panel)));
      }}>
        {panel === "publish" ? <PublicationReason /> : <label className="field">Reason<textarea name="reason" minLength={6} maxLength={500} required onChange={() => setReview(null)} /></label>}
        {btn(panel === "publish" ? "Publish" : "Prepare review",undefined,panel === "publish" ? "primary" : "outline",{ type: "submit",disabled: busy })}
      </form>
      {review && <div className="stack">
        {review.findings.map((finding) => <p role="status" key={finding}>{finding.replaceAll("_"," ")}</p>)}
        {review.id && <>
          <p>{paper.title} · revision {paper.revision}</p>
          {paper.sections.map((section) => <p key={section.code}>{section.title} · {section.items.length} questions · {section.duration / 60} minutes</p>)}
          {btn(panel === "publish" ? "Confirm publication" : "Confirm archive",() => run(async () => {
            await applyMockReview(paper,review,panel,requestId(review.id));
            completed(panel === "publish" ? "Mock published." : "Mock archived.");
          }),"primary",{ disabled: busy })}
        </>}
      </div>}
      {status}<div>{btn("Cancel",close,"outline",{ disabled: busy })}</div>
    </WorkspaceDialog>}
    {panel === "preview" && <WorkspaceDialog title="Staff mock preview" onClose={close} busy={busy}>
      <p>{paper.title} · {paper.draft ? "Draft" : "Published version"}</p>
      {paper.sections.map((section) => <details key={section.code}>
        <summary>{section.title} · {section.items.length} questions · {section.duration / 60} min</summary>
        <div className="chips">{section.items.map((item,index) => <button className="btn outline smallbtn" key={item.id}
          onClick={() => run(async () => setPreview(await getEditorialDraft(item.id,item.revisionId)))}
          disabled={busy}>{index+1}</button>)}</div>
      </details>)}
      {preview && <StaffQuestionPreview item={preview} />}
      {status}<div>{btn("Close",close,"outline",{ disabled: busy })}</div>
    </WorkspaceDialog>}
  </>;
}

function StaffQuestionPreview({ item }: { item: Awaited<ReturnType<typeof getEditorialDraft>> }) {
  const asset = useMemo(() => (id: string,signal: AbortSignal) => staffQuestionAssetUrl(id,item.revisionId,signal),[item.revisionId]);
  return <div className="card stack"><div className="question"><QuestionContent blocks={item.draft.prompt_blocks} loadAsset={asset} /></div>
    {item.draft.option_blocks.map((option) => <div key={option.id}
      className={"answer " + (option.id === item.draft.correct_option_id ? "correct" : "")}>
      <QuestionContent blocks={option.blocks} loadAsset={asset} /></div>)}
    <div className="explain"><QuestionContent blocks={item.draft.explanation_blocks} loadAsset={asset} /></div>
  </div>;
}
