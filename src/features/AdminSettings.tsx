import { useState } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { ApiError } from "../services/supabase/apiError";
import { contentFields } from "../services/supabase/content";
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
type Policy = { plan: string; version: number; features: { label: string; rule: string; details: string }[] };

async function loadPolicy(): Promise<Policy[]> {
  const result = await rpc("admin_access_policy", {});
  if (!Array.isArray(result)) throw new Error("Invalid policy response.");
  return result.map((entry) => {
    const plan = contentFields(entry);
    if (typeof plan.plan !== "string" || typeof plan.version !== "number" || !Array.isArray(plan.features)) {
      throw new Error("Invalid policy record.");
    }
    return { plan: plan.plan, version: plan.version, features: plan.features.map((value) => {
      const feature = contentFields(value);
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
  const billing = owner && isDodoTestOrigin(window.location.origin);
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
  return <div className="admin-settings">
    <div className="ad-head"><div><h2>Workspace settings</h2><p>Configuration, verification and audit history.</p></div></div>
    <nav className="admin-queue-tabs ad-tabs" aria-label="Settings sections">
      {tabs.map(([id, label]) => <button className="btn outline" type="button" aria-pressed={tab === id} key={id}
        onClick={() => setTab(id)}>{label}</button>)}
    </nav>
    {tab === "access" && <section className="stack">
      <h2>Effective access policy</h2>
      <p className="muted">View the active Free and Premium plan versions.</p>
      <div><button className="btn primary" disabled={busy} onClick={() => void read()}>
        {busy ? "Loading…" : policy ? "Refresh policy" : "Load policy"}
      </button></div>
      {error && <p role="alert">{error}</p>}
      {mfa && <RecentMfa allowEnrollment onVerified={() => void read()} />}
      {policy && <div className="admin-policy-plans">{policy.map((plan) => <section key={plan.plan} className="stack ad-surface">
        <h3 className="plan-heading">{plan.plan} · version {plan.version}</h3>
        <dl className="admin-policy-list">{plan.features.map(({ label, rule, details }) => <div key={label}>
          <dt>{label}</dt><dd>{rule}{details && <small>{details}</small>}</dd>
        </div>)}</dl>
      </section>)}</div>}
    </section>}
    {tab === "security" && <AdminSecurity />}
    {tab === "audit" && <AdminActivity heading="Editorial audit log" allowVerification />}
    {tab === "billing" && (billing ? <BillingOperations /> :
      <section><h2>Billing &amp; audit</h2><p className="muted">Dodo TEST operations are available to owners in the authorized test workspace.</p></section>)}
  </div>;
}
