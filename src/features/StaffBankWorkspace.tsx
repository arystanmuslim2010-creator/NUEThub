import { AdminRowActions } from "./AdminRowActions";
import { PublicationReason } from "../components/PublicationReason";
import { publishContent } from "../services/supabase/publication";
import { useEffect, useRef, useState } from "react";
import { btn, icon, tag } from "../components/ui";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { parseQuestionImport, questionImportColumns } from "../services/questionImport";
import { questionProvenance } from "../services/questionProvenance";
import { QuestionProvenance } from "./QuestionProvenance";
import { ApiError } from "../services/supabase/apiError";
import {
  applyKeyCorrection, applyQuestionChange, commitEditorialImport, createEditorialTopic, getEditorialDraft,
  getEditorialQuestions, getEditorialReports, getEditorialTaxonomy, previewEditorialImport, reviewKeyCorrection,
  reviewQuestionChange, saveEditorialDraft, updateEditorialReport, type EditorialQuestion,
  type BankCatalogFilters, type EditorialReview, type ImportReview, type QuestionScope,
} from "../services/supabase/editorial";
import { prepareAuthenticator, verifyAuthenticator } from "../services/supabase/mfa";
import { QuestionDraftEditor } from "./QuestionDraftEditor";
import { WorkshopIcon } from "../components/WorkshopIcon";
import { rpc } from "../services/supabase/rpc";

type DraftSnapshot = Awaited<ReturnType<typeof getEditorialDraft>>;
type Report = Awaited<ReturnType<typeof getEditorialReports>>[number];
type QuestionAction = "publish" | "archive" | "restore";
type Panel =
  | { kind: "edit"; id?: string; saved?: DraftSnapshot }
  | { kind: "import" }
  | { kind: "topic" }
  | { kind: "change"; row: EditorialQuestion; action: QuestionAction }
  | { kind: "discardRestored"; row: EditorialQuestion }
  | { kind: "correction"; saved: DraftSnapshot; revisionId: string }
  | { kind: "report"; report: Report };
const bank: QuestionScope = { owner_kind: "bank" };
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : "The operation failed.";
const reportLabel = (value: string) => value.replaceAll("_", " ");

export function StaffBankWorkspace({ publisher, archive = false, scope = bank, subjectId, reportsOnly = false, initialDraft,
  onReportsChanged }: {
  publisher: boolean; archive?: boolean; scope?: QuestionScope; subjectId?: string; reportsOnly?: boolean; initialDraft?: string;
  onReportsChanged?: () => void;
}) {
  const [taxonomy, setTaxonomy] = useState<Awaited<ReturnType<typeof getEditorialTaxonomy>>>(null);
  const [page, setPage] = useState<Awaited<ReturnType<typeof getEditorialQuestions>>>(null);
  const [reports, setReports] = useState<Report[]>(null);
  const [reportMode, setReportMode] = useState(reportsOnly);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [bankFilters, setBankFilters] = useState<BankCatalogFilters>({});
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [review, setReview] = useState<EditorialReview>(null);
  const [importReview, setImportReview] = useState<ImportReview>(null);
  const [factor, setFactor] = useState<{ id: string; qr?: string }>(null);
  const [mfaNeeded, setMfaNeeded] = useState(false);
  const request = useRef<{ key: string; id: string }>(null);
  const cursor = cursorStack.at(-1);

  useEffect(() => {
    if (!initialDraft) return;
    const operation = new AbortController();
    getEditorialDraft(initialDraft, undefined, operation.signal).then((draft) => {
      if (operation.signal.aborted) return;
      if (draft.ownerKind !== "bank") throw new ApiError("NOT_FOUND");
      setPanel({ kind: "edit", id: initialDraft, saved: draft });
    }).catch((cause) => { if (!operation.signal.aborted) setError(errorMessage(cause)); });
    return () => operation.abort();
  }, [initialDraft]);

  useEffect(() => {
    const operation = new AbortController();
    setLoading(true);
    if (reportsOnly) {
      getEditorialReports(operation.signal).then((result) => {
        if (!operation.signal.aborted) setReports(result);
      }).catch((cause) => {
        if (operation.signal.aborted) return;
        if (cause instanceof ApiError && cause.requiresAuthenticator) setMfaNeeded(true);
        setError(errorMessage(cause));
      })
        .finally(() => { if (!operation.signal.aborted) setLoading(false); });
      return () => operation.abort();
    }
    Promise.all([
      getEditorialTaxonomy(operation.signal),
      getEditorialQuestions(scope, archive, cursor, operation.signal, bankFilters),
    ]).then(([lists, result]) => {
      if (operation.signal.aborted) return;
      setTaxonomy(lists);
      setPage(result);
    }).catch((cause) => { if (!operation.signal.aborted) setError(errorMessage(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  }, [archive, cursor, reload, scope, reportsOnly, bankFilters]);

  function run(operation: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    void operation().catch((cause) => {
      if (cause instanceof ApiError && cause.requiresAuthenticator) setMfaNeeded(true);
      setError(errorMessage(cause));
    }).finally(() => { busyRef.current = false; setBusy(false); });
  }

  function key(data: unknown) {
    const payload = JSON.stringify(data);
    if (request.current?.key !== payload) request.current = { id: crypto.randomUUID(), key: payload };
    return request.current.id;
  }

  function open(next: Panel) {
    setError("");
    setNotice("");
    setMfaNeeded(false);
    setReview(null);
    setImportReview(null);
    request.current = null;
    setPanel(next);
  }

  function close() {
    setPanel(null);
    setError("");
    setMfaNeeded(false);
    setFactor(null);
  }

  function saved(message: string) {
    close();
    setReload((previous) => previous + 1);
    setNotice(message);
  }

  function loadReports() {
    setReportMode(true);
    run(async () => setReports(await getEditorialReports()));
  }

  const verification = (mfaNeeded || factor) && (
    <div className="notice stack">
      {!factor ? btn("Verify with authenticator", () => run(async () => setFactor(await prepareAuthenticator())),
        "outline smallbtn", { disabled: busy, type: "button" }) : (
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
          run(async () => {
            await verifyAuthenticator(factor.id, code);
            setFactor(null);
            setMfaNeeded(false);
            if (reportsOnly) {
              setReports(await getEditorialReports());
              onReportsChanged?.();
            } else setNotice("Verification complete. Repeat the requested action.");
          });
        }}>
          {factor.qr && <img src={factor.qr} width={144} height={144} alt="Scan this code with your authenticator app" />}
          <label className="field">Authenticator code
            <input name="code" required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" /></label>
          {btn("Verify", undefined, "primary smallbtn", { type: "submit", disabled: busy })}
        </form>
      )}
    </div>
  );
  const status = <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{verification}</>;
  const blocked = busy || loading;
  const subjects = taxonomy?.subjects ?? [];
  const topics = taxonomy?.topics ?? [];
  const rows = (page?.items ?? []).filter((row) => scope.owner_kind !== "mock" || scope.mock_section_code === row.sectionCode)
    .filter((row) => scope.owner_kind === "bank" || !filter || [row.id, row.number?.toString(),
    subjects.find((item) => item.id === row.subjectId)?.title,
    topics.find((item) => item.id === row.topicId)?.title].some((value) => value?.toLowerCase().includes(filter)));

  return (
    <>
      <div className={reportsOnly ? "admin-queue-list" : "ad-catalog"}>
        {!reportsOnly && <><div className="ad-head row between wraprow">
          <p>{scope.owner_kind === "bank" ? "Find questions by number, topic or prompt." : "Manage the questions owned by this collection."}</p>
          <div className="ad-actions row wraprow">
            {!archive && !reportMode && <>
              {btn("Import CSV / JSON", () => open({ kind: "import" }), "outline smallbtn", { disabled: blocked })}
              {btn("New topic", () => open({ kind: "topic" }), "outline smallbtn", { disabled: blocked || !taxonomy })}
              {btn(<>New question {icon("plus", 14)}</>, () => open({ kind: "edit" }), "primary",
                { disabled: blocked || !taxonomy })}
            </>}
            {publisher && !archive && btn(reportMode ? "Question Bank" : "Reports",
              reportMode ? () => { setReportMode(false); setError(""); setMfaNeeded(false); } : loadReports,
              "outline smallbtn", { disabled: busy })}
          </div>
        </div>
        {!reportMode && <form className="ad-catalog-filters" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const value = (name: string) => String(fields.get(name) ?? "").trim() || undefined;
          if (scope.owner_kind !== "bank") { setFilter(value("q")?.toLowerCase() ?? ""); return; }
          setCursorStack([]);
          setBankFilters({ search_text: value("q"), status_filter: value("status"), subject_filter: value("subject"),
            topic_filter: value("topic"), level_filter: value("level"), access_filter: value("access") });
        }}>
          <input name="q" type="search" aria-label={scope.owner_kind === "bank" ? "Search questions" : "Find visible questions"}
            placeholder={scope.owner_kind === "bank" ? "Number, topic or prompt" : "Find on this page"} maxLength={120} />
          {scope.owner_kind === "bank" && <>
            <select name="status" aria-label="Status"><option value="">All statuses</option>
              {(archive ? ["archived", "withdrawn"] : ["draft", "published"]).map((status) => <option key={status}>{status}</option>)}</select>
            <select name="subject" aria-label="Subject"><option value="">All subjects</option>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.title}</option>)}</select>
            <select name="topic" aria-label="Topic"><option value="">All topics</option>
              {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}</select>
            <select name="level" aria-label="Level"><option value="">All levels</option>
              {["easy", "medium", "hard"].map((level) => <option key={level}>{level}</option>)}</select>
            <select name="access" aria-label="Access"><option value="">Any access</option>
              <option value="free">Free</option><option value="premium">Premium</option></select>
          </>}
          {btn("Find", undefined, "outline smallbtn", { type: "submit", disabled: blocked })}
          <span className="small muted" role="status">{!loading && page?.total != null && page.total + " matching questions"}</span>
        </form>}</>}
        {!panel && status}
        {reportMode ? (
          <div className="stack">
            {reports === null ? (busy || loading ? <p role="status">Loading reports…</p> :
              (mfaNeeded || factor) && <p role="status">Reports require recent verification.</p>) :
              reports.length === 0 ? <p className="admin-empty">No reports.</p> : reports.map((report) => reportsOnly ? (
                <div key={report.id} className="studio-report-row">
                  <button className="admin-task" aria-label={"Review report: " + reportLabel(report.reason)}
                    disabled={busy || ["resolved", "rejected"].includes(report.status)}
                    onClick={() => open({ kind: "report", report })}>
                    <span className="admin-task-mark"><WorkshopIcon name="report" /></span>
                    <span className="admin-task-copy"><strong>{reportLabel(report.reason)}</strong><small>{report.detail}</small></span>
                    <span className="admin-status" data-kind="report">{reportLabel(report.status)}</span>
                    <span className="admin-task-arrow" aria-hidden="true">↗</span>
                  </button>
                  {report.reason === "incorrect_key" && btn("Review key", () => run(async () =>
                    open({ kind: "correction", saved: await getEditorialDraft(report.questionId, report.revisionId),
                      revisionId: report.revisionId })), "outline smallbtn", { disabled: busy })}
                </div>
              ) : (
                <div key={report.id} className="row between wraprow">
                  <div><b>{reportLabel(report.reason)}</b> {tag(report.status)}<p>{report.detail}</p></div>
                  <div className="row wraprow">
                    {report.status !== "resolved" && report.status !== "rejected" &&
                      btn("Review report", () => open({ kind: "report", report }), "outline smallbtn", { disabled: busy })}
                    {report.reason === "incorrect_key" && btn("Review key", () => run(async () =>
                      open({ kind: "correction", saved: await getEditorialDraft(report.questionId, report.revisionId),
                        revisionId: report.revisionId })), "outline smallbtn", { disabled: busy })}
                  </div>
                </div>
              ))}
            {btn("Refresh reports", loadReports, "outline smallbtn", { disabled: blocked })}
          </div>
        ) : (
          <div className="tablewrap ad-list">
            <table role="table">
              <thead role="rowgroup"><tr role="row"><th scope="col">Question</th><th scope="col">Subject / topic</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody role="rowgroup">
                {rows.map((row) => (
                  <tr role="row" key={row.id}>
                    <td><b>{row.number === null ? row.id : "#" + row.number}</b>
                      <small className="ad-version">{row.snippet || (row.draftRevisionId ? "Working draft" : "Published version")}</small></td>
                    <td>{subjects.find((subject) => subject.id === row.subjectId)?.title}<br />
                      <span className="small muted">{[topics.find((topic) => topic.id === row.topicId)?.title, row.difficulty, row.tier].filter(Boolean).join(" · ")}</span></td>
                    <td>{tag(row.status, row.status === "published" ? "good" : "warn")}
                      {row.version != null && <small className="ad-version">{row.draftRevisionId ? "Draft" : "Version"} {row.version}</small>}</td>
                    <td><AdminRowActions>
                      {row.status !== "withdrawn" && (row.status !== "archived" || row.draftRevisionId) &&
                        btn("Edit", () => run(async () =>
                          open({ kind: "edit", id: row.id, saved: await getEditorialDraft(row.id) })), "outline smallbtn", { disabled: blocked })}
                      {publisher && row.draftRevisionId && row.status !== "withdrawn" &&
                        btn("Publish", () => open({ kind: "change", row, action: "publish" }), "primary smallbtn", { disabled: blocked })}
                      {publisher && row.status === "archived" && !row.draftRevisionId &&
                        btn("Restore draft", () => open({ kind: "change", row, action: "restore" }), "outline smallbtn", { disabled: blocked })}
                      {publisher && archive && row.status === "archived" && row.draftRevisionId &&
                        btn("Discard restored draft", () => open({ kind: "discardRestored", row }), "outline smallbtn", { disabled: blocked })}
                      {publisher && row.status !== "archived" && row.status !== "withdrawn" &&
                        btn("Archive", () => open({ kind: "change", row, action: "archive" }), "danger smallbtn", { disabled: blocked })}
                    </AdminRowActions></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="empty" role="status">{loading ? "Loading questions…" : "No questions to display."}</p>}
          </div>
        )}
        {!reportMode && (cursor || page?.next) && <div className="row between">
          {btn("Previous", () => setCursorStack((stack) => stack.slice(0, -1)), "outline smallbtn", { disabled: blocked || !cursor })}
          {btn("Next", () => setCursorStack((stack) => [...stack, page.next]), "outline smallbtn", { disabled: blocked || !page?.next })}
        </div>}
      </div>
      {scope.owner_kind === "bank" && !archive && !reportMode && <div className="section"><div className="notice">
        Question Bank questions are independent of fixed stages and reserved mock papers.
      </div></div>}
      {panel?.kind === "edit" && taxonomy && <QuestionDraftEditor key={panel.id ?? "new"} taxonomy={taxonomy}
        saved={panel.saved?.draft} snapshotId={panel.saved?.revisionId} busy={busy} error={error} onClose={close}
        fixedSubject={subjectId} topicRequired={scope.owner_kind === "bank"}
        onSave={(draft, requestId) => run(async () => {
          await saveEditorialDraft(draft, requestId, scope,
            panel.id && { id: panel.id, revision: panel.saved.revision });
          saved("Draft saved.");
        })} />}
      {panel?.kind === "topic" && <WorkspaceDialog title="Create topic" busy={busy} onClose={close}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const topic = [String(form.get("subject")), String(form.get("title")).trim(), String(form.get("code")).trim()] as const;
          run(async () => { await createEditorialTopic(...topic, key(topic)); saved("Topic created."); });
        }}>
          <label className="field">Subject<select name="subject" required>
            {subjects.filter((subject) => subject.active).map((subject) =>
              <option key={subject.id} value={subject.id}>{subject.title}</option>)}</select></label>
          <label className="field">Title<input name="title" required maxLength={140} /></label>
          <label className="field">Code<input name="code" required pattern="[a-z][a-z0-9_\-]{0,79}" maxLength={80} /></label>
          {status}
          <div className="row between">{btn("Cancel", close, "outline", { type: "button", disabled: busy })}
            {btn("Save topic", undefined, "primary", { type: "submit", disabled: busy })}</div>
        </form>
      </WorkspaceDialog>}
      {panel?.kind === "import" && <WorkspaceDialog title="Import questions" busy={busy} onClose={close}>
        <form className="stack" onChange={() => setImportReview(null)} onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const file = fields.get("file");
          if (!(file instanceof File)) return;
          run(async () => {
            const rows = await parseQuestionImport(file, questionProvenance(fields));
            setImportReview(await previewEditorialImport(scope, rows, key(rows)));
          });
        }}>
          <label className="field">CSV or JSON file
            <input type="file" name="file" accept=".csv,.json" required onChange={() => setImportReview(null)} /></label>
          <QuestionProvenance batch />
          <p className="muted small">Up to 500 questions and 10 MiB. The preview reports errors per row.</p>
          <details><summary>Import columns</summary><p className="small muted">{questionImportColumns.join(", ")}</p></details>
          {btn("Preview import", undefined, "outline", { type: "submit", disabled: busy })}
        </form>
        {importReview && <div className="stack">
          <p role="status">{importReview.valid ? "Ready to create drafts." : "Correct the rows with errors before importing."}</p>
          {importReview.rows.filter((row) => row.errors.length || row.warnings.length).map((row) =>
            <p key={row.index}>Row {row.index} {row.ref ?? ""} · {[...row.errors, ...row.warnings].map(reportLabel).join(", ")}</p>)}
          {btn("Create " + importReview.rows.length + " drafts", () => run(async () => {
            const count = await commitEditorialImport(importReview, key(["commit", importReview.id]));
            saved(count + " drafts imported.");
          }), "primary", { disabled: busy || !importReview.valid })}
        </div>}
        {status}<div>{btn("Close", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
      {panel?.kind === "change" && <WorkspaceDialog title={
        { publish: "Publish question", archive: "Review archive", restore: "Review restoration" }[panel.action]
      } onClose={close} busy={busy}>
        <form className="stack" onChange={() => setReview(null)} onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const reason = String(fields.get("reason") ?? "").trim() || undefined;
          if (panel.action === "publish") {
            const args = { kind: "question", entity_id: panel.row.id, expected_revision: panel.row.revision,
              semantic_change: fields.get("cosmetic") !== "on", reason };
            run(async () => { await publishContent({ ...args, request_id: key(args) }); saved("Question published."); });
          } else run(async () => setReview(await reviewQuestionChange(panel.row.id, panel.row.revision, panel.action, reason, true)));
        }}>
          {panel.action === "publish" ? <PublicationReason>
            {panel.row.liveRevisionId && <label className="row"><input name="cosmetic" type="checkbox" style={{ width: "auto" }} />
              This change preserves the assessed skill and answer.</label>}
          </PublicationReason> : <label className="field">Reason<textarea name="reason" required minLength={6} maxLength={500} /></label>}
          {btn(panel.action === "publish" ? "Publish" : "Prepare review", undefined, panel.action === "publish" ? "primary" : "outline",
            { type: "submit", disabled: busy })}
        </form>
        {review && <div className="stack">
          {review.findings.length ? review.findings.map((finding) => <p key={finding} role="status">{reportLabel(finding)}</p>) : <>
            <p>Question revision {String(review.manifest.revision)} · {String(review.manifest.current_status)}</p>
            {panel.action === "publish" && <p>Draft version {String(review.manifest.version)} · {String(review.manifest.access_tier)}</p>}
            {btn({ publish: "Confirm publish", archive: "Confirm archive", restore: "Create restored draft" }[panel.action],
              () => run(async () => {
                await applyQuestionChange(review, panel.row.revision, panel.action, key([panel.action, review.id]));
                saved({ publish: "Question published.", archive: "Question archived.", restore: "Restored draft created." }[panel.action]);
              }), "primary", { disabled: busy || !review.id })}
          </>}
        </div>}
        {status}<div>{btn("Cancel", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
      {panel?.kind === "discardRestored" && <WorkspaceDialog title="Discard restored draft?" onClose={close} busy={busy}>
        <p>Question #{panel.row.number}. The archived version and learner history will remain available.</p>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
          const args = { question_id: panel.row.id, expected_revision: panel.row.revision, reason };
          run(async () => {
            await rpc("admin_discard_restored_bank_draft", { ...args, request_id: key(args) });
            saved("The question was returned to the archive.");
          });
        }}>
          <label className="field">Reason for discarding<textarea name="reason" required minLength={6} maxLength={500} /></label>
          <div className="row wraprow">
            {btn("Cancel", close, "outline", { type: "button", disabled: busy })}
            {btn("Discard draft", undefined, "primary", { type: "submit", disabled: busy })}
          </div>
        </form>
        {status}
      </WorkspaceDialog>}
      {panel?.kind === "report" && <WorkspaceDialog title="Moderate report" busy={busy} onClose={close}>
        <p>{panel.report.detail}</p>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const next = String(fields.get("status"));
          const reason = String(fields.get("reason")).trim();
          run(async () => {
            await updateEditorialReport(panel.report.id, panel.report.revision, next, reason,
              key([panel.report.id, next, reason]));
            setReports(await getEditorialReports());
            onReportsChanged?.();
            saved("Report updated.");
          });
        }}>
          <label className="field">Status<select name="status" defaultValue="resolved">
            {panel.report.status === "open" && <option value="investigating">Investigating</option>}
            <option value="resolved">Resolved</option><option value="rejected">Rejected</option>
          </select></label>
          <label className="field">Reason<textarea name="reason" required minLength={6} maxLength={500} /></label>
          {btn("Save resolution", undefined, "primary", { type: "submit", disabled: busy })}
        </form>
        {status}<div>{btn("Cancel", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
      {panel?.kind === "correction" && <WorkspaceDialog title="Review answer-key correction" busy={busy} onClose={close}>
        <form className="stack" onChange={() => setReview(null)} onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          run(async () => setReview(await reviewKeyCorrection(panel.revisionId, String(fields.get("key")), String(fields.get("reason")))));
        }}>
          <label className="field">Correct option<select name="key" defaultValue="" required>
            <option value="">Select corrected option</option>
            {panel.saved.draft.option_blocks.map((option, index) =>
              <option key={option.id} value={option.id}>{String.fromCharCode(65 + index)}</option>)}
          </select></label>
          <label className="field">Reason<textarea name="reason" required minLength={6} maxLength={500} /></label>
          {btn("Review impact", undefined, "outline", { type: "submit", disabled: busy })}
        </form>
        {review && <div className="stack"><p>{String(review.manifest.practice_changes)} practice answers will change.</p>
          {btn("Apply correction", () => run(async () => {
            await applyKeyCorrection(review, key(["correction", review.id])); saved("Correction applied.");
          }), "primary", { disabled: busy || !review.id })}</div>}
        {status}<div>{btn("Cancel", close, "outline", { disabled: busy })}</div>
      </WorkspaceDialog>}
    </>
  );
}
