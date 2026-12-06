import { useEffect, useRef, useState, type FormEvent } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { ApiError } from "../services/supabase/apiError";
import { rpc } from "../services/supabase/rpc";
import { getStudent, getStudentSummary, listStudents, type StudentDetail, type StudentSummary, type SupportQuery } from "../services/supabase/studentSupport";
import { BillingOperations, StaffBilling } from "./StaffBilling";
import { isDodoTestOrigin } from "../services/supabase/dodoTestOrigin";

const dateTime = (value: string | null) => value ? new Date(value).toLocaleString() : "—";
const planLabel = (plan: StudentDetail["plan"]) => plan === "premium" ? "Premium" : "Free";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request failed.";

export function StaffStudents({ owner }: { owner: boolean }) {
  const [query, setQuery] = useState<SupportQuery>();
  const [page, setPage] = useState<Awaited<ReturnType<typeof listStudents>>>();
  const [cursors, setCursors] = useState<string[]>([]);
  const [student, setStudent] = useState<StudentDetail>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mfa, setMfa] = useState(false);
  const [summary, setSummary] = useState<StudentSummary>(null);

  useEffect(() => {
    const stop = new AbortController();
    getStudentSummary(stop.signal).then((value) => {
      if (!stop.signal.aborted) setSummary(value);
    }).catch(() => { if (!stop.signal.aborted) setSummary(null); });
    return () => stop.abort();
  }, [query]);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMfa(false);
    try { await operation(); }
    catch (cause) {
      setError(errorMessage(cause));
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
    } finally { setBusy(false); }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const plan = fields.get("plan");
    const next: SupportQuery = {
      purpose: String(fields.get("purpose")).trim(), search: String(fields.get("search")).trim(),
      plan_filter: plan === "free" || plan === "premium" ? plan : undefined,
    };
    setQuery(undefined);
    setPage(undefined);
    void run(async () => {
      setPage(await listStudents(next));
      setQuery(next);
      setCursors([]);
    });
  }

  function changePage(next: string[]) {
    if (!query) return;
    void run(async () => {
      setPage(await listStudents(query, next.at(-1)));
      setCursors(next);
    });
  }

  return <section className="ad-catalog stack">
    <div className="ad-head"><h2>Student accounts</h2><p>Search the directory for an account support request.</p></div>
    {summary && <dl className="ad-student-summary">
      <div><dt>Learner accounts</dt><dd>{summary.total}</dd></div>
      <div><dt>Effective Premium access</dt><dd>{summary.premium}</dd></div>
    </dl>}
    <form className="ad-student-filters stack" onSubmit={search}>
      <label className="field">Support reason
        <input name="purpose" required maxLength={300} placeholder="Why are you opening student records?" />
      </label>
      <div className="grid2">
        <label className="field">Search by name or email<input name="search" type="search" maxLength={120} /></label>
        <label className="field">Plan<select name="plan" aria-label="Plan">
          <option value="">All plans</option><option value="free">Free</option><option value="premium">Premium</option>
        </select></label>
      </div>
      <div><button className="btn primary" disabled={busy}>Find students</button></div>
    </form>
    {error && <p role="alert">{error}</p>}
    {mfa && <RecentMfa onVerified={() => { setMfa(false); setError(""); }} />}
    {page && query && <>
      {page.items.length === 0 && <p role="status">No matching students.</p>}
      {page.items.map((row) => <div className="ad-student-row" key={row.id}>
        <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <strong>{row.name || row.email || "Student"}</strong>
          {row.name && row.email && <div className="muted">{row.email}</div>}
        </div>
        <div className="small muted">{planLabel(row.plan)}</div>
        <div className="small muted">{row.status}</div>
        <button className="btn outline smallbtn" disabled={busy}
          onClick={() => void run(async () => setStudent(await getStudent(row.id, query.purpose)))}>
          Open <span aria-hidden="true">↗</span>
        </button>
      </div>)}
      {(cursors.length > 0 || page.nextCursor) && <div className="row">
        <button className="btn outline smallbtn" disabled={busy || cursors.length === 0}
          onClick={() => changePage(cursors.slice(0, -1))}>Previous</button>
        <button className="btn outline smallbtn" disabled={busy || !page.nextCursor}
          onClick={() => page.nextCursor && changePage([...cursors, page.nextCursor])}>Next</button>
      </div>}
      {student && <StudentProfile owner={owner} student={student} purpose={query.purpose} onClose={() => setStudent(undefined)}
        onChange={async () => {
          setStudent(await getStudent(student.id, query.purpose));
          setPage(await listStudents(query, cursors.at(-1)));
        }} />}
    </>}
    {owner && isDodoTestOrigin(window.location.origin) && <BillingOperations />}
  </section>;
}

function StudentProfile({ owner, student, purpose, onClose, onChange }: {
  owner: boolean; student: StudentDetail; purpose: string; onClose: () => void; onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [mfa, setMfa] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");
  const request = useRef<{ payload: string; id: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);

  async function changeAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMfa(false);
    setSuccess("");
    const fields = new FormData(event.currentTarget);
    const grant = String(fields.get("grant"));
    const reason = String(fields.get("reason")).trim();
    const expires = new Date(String(fields.get("expires")));
    if (!grant && !Number.isFinite(expires.getTime())) {
      setError("Enter when Premium should expire.");
      return;
    }
    const valid_until = grant ? undefined : expires.toISOString();
    const payload = JSON.stringify({ grant, reason, valid_until });
    if (request.current?.payload !== payload) request.current = { payload, id: crypto.randomUUID() };
    const request_id = request.current.id;
    setBusy(true);
    try {
      if (grant) await rpc("admin_revoke_grant", { grant_id: grant, reason, request_id });
      else await rpc("admin_grant_access", { target: student.id, valid_until, reason, request_id });
      request.current = null;
      form.current?.reset();
      setSuccess(grant ? "Manual Premium grant revoked." : "Manual Premium grant saved.");
      await onChange();
    } catch (cause) {
      setError(errorMessage(cause));
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
    } finally { setBusy(false); }
  }

  const { progress } = student;
  return <WorkspaceDialog title="Student profile" busy={busy} onClose={onClose}>
    <div className="stack">
      <div style={{ overflowWrap: "anywhere" }}>
        <h3 tabIndex={0}>{student.name || student.email || "Student"}</h3>
        {student.name && <p>{student.email}</p>}
        <p>{planLabel(student.plan)} · {student.status}</p>
      </div>
      <dl className="grid2">
        <div><dt>Joined</dt><dd>{dateTime(student.joinedAt)}</dd></div>
        <div><dt>Exam date</dt><dd>{student.examDate ?? "—"}</dd></div>
        <div><dt>Daily goal</dt><dd>{student.dailyGoal}</dd></div>
        <div><dt>Raw score goal</dt><dd>{student.rawGoalTotal === null ? "—" : student.rawGoalCorrect + "/" + student.rawGoalTotal}</dd></div>
      </dl>
      <h3>Learning progress</h3>
      <dl className="grid2">
        <div><dt>Questions practiced</dt><dd>{progress.questions}</dd></div>
        <div><dt>Checked answers</dt><dd>{progress.checked}</dd></div>
        <div><dt>Path stages completed</dt><dd>{progress.stages}</dd></div>
        <div><dt>Mock tests completed</dt><dd>{progress.mocks}</dd></div>
        <div><dt>Words reviewed</dt><dd>{progress.words}</dd></div>
        <div><dt>Words mastered</dt><dd>{progress.mastered}</dd></div>
        <div><dt>Last learning activity</dt><dd>{dateTime(progress.lastActivity)}</dd></div>
      </dl>
      {isDodoTestOrigin(window.location.origin) && <StaffBilling target={student.id} purpose={purpose} owner={owner} />}
      {owner && <>
        <h3>Manual Premium</h3>
        <form className="stack" ref={form} onSubmit={changeAccess}>
          <label className="field">Access action<select name="grant" aria-label="Access action" defaultValue="" required={student.status !== "active"}>
            <option value="" disabled={student.status !== "active"}>{student.status === "active" ? "Grant Premium" : "Choose a grant to revoke"}</option>
            {student.manualGrants.map((g) => <option key={g.id} value={g.id}>Revoke grant ending {dateTime(g.validUntil)}</option>)}
          </select></label>
          {student.status === "active" && <label className="field">Grant expires at
            <input name="expires" type="datetime-local" />
          </label>}
          <label className="field">Reason<textarea name="reason" required maxLength={300} /></label>
          <div><button className="btn primary" disabled={busy || (student.status !== "active" && !student.manualGrants.length)}>
            Save Premium change
          </button></div>
        </form>
      </>}
      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
      {mfa && <RecentMfa onVerified={() => { setMfa(false); setError(""); setSuccess("Verified. Submit the Premium change again."); }} />}
      <div><button className="btn outline" disabled={busy} onClick={onClose}>Close</button></div>
    </div>
  </WorkspaceDialog>;
}
