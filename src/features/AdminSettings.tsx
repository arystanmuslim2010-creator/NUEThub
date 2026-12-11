import { useEffect, useState } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { ApiError } from "../services/supabase/apiError";
import { contentFields } from "../services/supabase/content";
import { listMockTests } from "../services/supabase/exam";
import { isDodoTestOrigin } from "../services/supabase/dodoTestOrigin";
import { rpc } from "../services/supabase/rpc";
import { AdminSecurity } from "./AdminSecurity";
import { AdminActivity } from "./AdminActivity";
import { BillingOperations } from "./StaffBilling";

const labels: Record<string, string> = {
  bank: "Question Bank", fixed_path: "Fixed Path", adaptive_path: "Adaptive Path", mock: "Mock Tests",
  custom_mock: "Custom mock", vocab: "Vocabulary", analytics: "Analytics",
};
const tabs = [["access", "Access & limits"], ["security", "Security"], ["audit", "Audit log"], ["billing", "Billing"]] as const;
const fields = [
  ["bank", "Shared Bank + Adaptive daily question budget", 1, 200, "bank", "maximum"],
  ["adaptiveSessions", "Adaptive sessions per day", 0, 20, "adaptive_path", "maximum"],
  ["adaptiveItems", "Questions per Adaptive session", 1, 50, "adaptive_path", "items"],
  ["vocabSessions", "Vocabulary sessions per day", 0, 20, "vocab", "maximum"],
  ["mockAttempts", "Free Mock attempts (lifetime)", 0, 10, "mock", "maximum"],
] as const;
type Allowances = Record<typeof fields[number][0], number>;
type Policy = { plan: string; version: number; allowances: Allowances | null; features: { label: string; rule: string; details: string }[] };

async function loadPolicy(): Promise<Policy[]> {
  const result = await rpc("admin_access_policy", {});
  if (!Array.isArray(result)) throw new Error("Invalid policy response.");
  return result.map((entry) => {
    const plan = contentFields(entry);
    if (typeof plan.plan !== "string" || typeof plan.version !== "number" || !Array.isArray(plan.features)) {
      throw new Error("Invalid policy record.");
    }
    const features = plan.features.map(contentFields);
    const entries = fields.map(([key, , , , source, property]) => [key, features.find((feature) => feature.feature === source)?.[property]] as const);
    const allowances = plan.plan === "free" && entries.every(([, value]) => typeof value === "number")
      ? Object.fromEntries(entries) as Allowances : null;
    return { plan: plan.plan, version: plan.version, allowances, features: features.map((feature) => {
      const label = typeof feature.feature === "string" ? labels[feature.feature] : undefined;
      if (!label) throw new Error("Unknown access feature.");
      const rule = !feature.enabled ? "Disabled" : feature.cadence === "none" ? "No allocation cap" :
        [feature.maximum, feature.unit, feature.cadence].join(" ");
      const details = [Array.isArray(feature.minutes) && feature.minutes.join(" / ") + " min",
        typeof feature.items === "number" && "Up to " + feature.items + " per session"].filter(Boolean).join(" · ");
      return { label, rule, details };
    }) };
  });
}

export function AdminSettings({ owner }: { owner: boolean }) {
  const [tab, setTab] = useState<typeof tabs[number][0]>("access");
  const [policy, setPolicy] = useState<Policy[]>(null);
  const [busy, setBusy] = useState(false);
  const [mfa, setMfa] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mockPreviews, setMockPreviews] = useState<string[]>(null);
  const [previewError, setPreviewError] = useState(false);
  const [review, setReview] = useState<{ previous: Allowances; next: Allowances; version: number; requestId: string }>(null);
  const billing = owner && isDodoTestOrigin(window.location.origin);
  const free = policy?.find((plan) => plan.plan === "free");
  const policyVersion = free?.version;
  useEffect(() => {
    if (!owner || !policyVersion || tab !== "access") return;
    const operation = new AbortController();
    setMockPreviews(null);
    setPreviewError(false);
    async function readPreviews() {
      const titles: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await listMockTests(undefined, cursor, operation.signal);
        titles.push(...page.items.filter((item) => item.preview).map((item) => item.title));
        cursor = page.next ?? undefined;
      } while (cursor && !operation.signal.aborted);
      if (!operation.signal.aborted) setMockPreviews(titles);
    }
    void readPreviews().catch(() => { if (!operation.signal.aborted) setPreviewError(true); });
    return () => operation.abort();
  }, [owner, policyVersion, tab]);
  async function read() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMfa(false);
    try { setPolicy(await loadPolicy()); }
    catch (cause) {
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
      setError(cause instanceof Error ? cause.message : "Access policy could not be loaded.");
    } finally { setBusy(false); }
  }

  async function publish(reason: string) {
    if (!review || busy) return;
    setBusy(true);
    setMfa(false);
    setError("");
    try {
      const result = contentFields(await rpc("admin_publish_free_policy", {
        expected_version: review.version, allowances: review.next, reason, request_id: review.requestId,
      }));
      setNotice("Free plan version " + result.version + " is effective for new sessions.");
      setReview(null);
      setPolicy(await loadPolicy());
    } catch (cause) {
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
      setError(cause instanceof Error ? cause.message : "Access policy could not be published.");
    } finally { setBusy(false); }
  }
  return <div className="admin-settings">
    <div className="ad-head"><div><h2>Workspace settings</h2><p>Configuration, verification and audit history.</p></div></div>
    <nav className="admin-queue-tabs ad-tabs" aria-label="Settings sections">
      {tabs.map(([id, label]) => <button className="btn outline" type="button" aria-pressed={tab === id} key={id}
        onClick={() => setTab(id)}>{label}</button>)}
    </nav>
    {tab === "access" && <section className="stack">
      <div className="row between wraprow"><h2>Effective access policy</h2>
      <button className="btn outline smallbtn" disabled={busy} onClick={() => void read()}>
        {busy ? "Loading…" : policy ? "Refresh policy" : "Load policy"}
      </button></div>
      {error && !review && <p role="alert">{error}</p>}
      {mfa && !review && <RecentMfa allowEnrollment onVerified={() => void read()} />}
      {notice && <p role="status">{notice}</p>}
      {owner && free?.allowances && <div className="ad-editor-layout">
        <form className="ad-surface ad-question-content stack" key={free.version} onSubmit={(event) => {
          event.preventDefault();
          const previous = free.allowances;
          const values = new FormData(event.currentTarget);
          const next = Object.fromEntries(fields.map(([key]) => [key, Number(values.get(key))])) as Allowances;
          setError("");
          if (next.adaptiveSessions > 0 && next.adaptiveItems > next.bank) {
            setError("Questions per Adaptive session must fit the shared daily question budget.");
            return;
          }
          if (fields.every(([key]) => previous[key] === next[key])) {
            setError("Change at least one allowance.");
            return;
          }
          setReview({ previous, next, version: free.version, requestId: crypto.randomUUID() });
        }}>
          <h3>Free plan allowances <span className="small muted">· v{free.version}</span></h3>
          <p className="ad-explain">Versioned settings apply to new sessions. Existing sessions keep their original access.</p>
          <div className="ad-pair">{fields.map(([key, label, min, max]) => <label className="field" key={key}>
            {label}<input type="number" name={key} required min={min} max={max} step={1} defaultValue={free.allowances[key]} />
          </label>)}</div>
          <div><button className="btn primary" disabled={busy}>Review changes</button></div>
        </form>
        <aside className="ad-inspector"><div className="ad-revision">
          <h3>Free Mock preview</h3>
          <p>The Free mock catalogue is determined by the preview setting on each published paper.</p>
          {previewError ? <p>Published previews could not be loaded.</p> : !mockPreviews ? <p>Loading published previews…</p> :
            mockPreviews.length > 0 ? <ul>{mockPreviews.map((title, index) => <li key={index}>{title}</li>)}</ul> :
              <p>No published paper is eligible for Free preview.</p>}
          <a className="btn outline smallbtn" href="/workspace/admin/mock-tests">Open Mock Builder <span aria-hidden="true">↗</span></a>
        </div></aside>
      </div>}
      {policy && <div className="admin-policy-plans">{policy.map((plan) => <section key={plan.plan} className="stack ad-surface">
        <h3 className="plan-heading">{plan.plan} · version {plan.version}</h3>
        <dl className="admin-policy-list">{plan.features.map(({ label, rule, details }) => <div key={label}>
          <dt>{label}</dt><dd>{rule}{details && <small>{details}</small>}</dd>
        </div>)}</dl>
      </section>)}</div>}
      {review && <WorkspaceDialog title="Review Free plan changes" busy={busy}
        onClose={() => { setReview(null); setError(""); setMfa(false); }}>
        <p>Version {review.version} → {review.version + 1}. Changes take effect when confirmed.</p>
        <dl className="admin-policy-list">{fields.filter(([key]) => review.previous[key] !== review.next[key]).map(([key, label]) =>
          <div key={key}><dt>{label}</dt><dd>{review.previous[key]} → {review.next[key]}</dd></div>)}</dl>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          void publish(String(new FormData(event.currentTarget).get("reason") ?? "").trim());
        }}>
          <label className="field">Reason for change<textarea name="reason" required minLength={6} maxLength={500} /></label>
          <div className="row wraprow ad-dialog-actions">
            <button className="btn outline" type="button" disabled={busy} onClick={() => { setReview(null); setError(""); setMfa(false); }}>Cancel</button>
            <button className="btn primary" disabled={busy}>Confirm new version</button>
          </div>
        </form>
        {error && <p role="alert">{error}</p>}
        {mfa && <RecentMfa onVerified={() => { setMfa(false); setError(""); }} />}
      </WorkspaceDialog>}
    </section>}
    {tab === "security" && <AdminSecurity />}
    {tab === "audit" && <AdminActivity heading="Editorial audit log" allowVerification paginated />}
    {tab === "billing" && (billing ? <BillingOperations /> :
      <section><h2>Billing &amp; audit</h2><p className="muted">Dodo TEST operations are available to owners in the authorized test workspace.</p></section>)}
  </div>;
}
