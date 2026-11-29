import { useState, type FormEvent } from "react";
import { RecentMfa } from "../components/RecentMfa";
import { ApiError } from "../services/supabase/apiError";
import { actOnBilling, billingAudit, billingIncidents, studentBilling, type BillingAudit,
  type BillingIncident, type BillingView } from "../services/supabase/dodoBilling";
import { BillingSummary } from "./BillingControls";

function useBillingAction() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [mfa,setMfa] = useState(false);
  async function run(action:()=>Promise<void>) {
    if (busy) return;
    setBusy(true);setError("");setMfa(false);
    try { await action(); }
    catch(cause) {
      setError(cause instanceof Error ? cause.message : "Billing is unavailable.");
      setMfa(cause instanceof ApiError && cause.requiresAuthenticator);
    } finally { setBusy(false); }
  }
  const status=<>
    {error && <p role="alert">{error}</p>}
    {mfa && <RecentMfa onVerified={()=>{setMfa(false);setError("");}} />}
  </>;
  return {busy,run,status};
}

export function StaffBilling({ target,purpose,owner }: { target:string;purpose:string;owner:boolean }) {
  const [data,setData] = useState<BillingView>();
  const [cancelled,setCancelled] = useState(false);
  const {busy,run,status}=useBillingAction();
  function cancel(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason=String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    void run(async ()=>{
      await actOnBilling({action:"owner_cancel",target,reason});
      setCancelled(true);
      setData(await studentBilling(target,purpose));
    });
  }
  return <section className="stack">
    <h3>TEST subscription and payments</h3>
    <div><button className="btn outline smallbtn" disabled={busy} onClick={()=>void run(async ()=>setData(await studentBilling(target,purpose)))}>
      {data ? "Refresh billing history" : "View billing history"}
    </button></div>
    {data && <BillingSummary data={data} />}
    {data && !data.subscription && !data.payments.length && <p>No Dodo TEST payment history.</p>}
    {cancelled && <p role="status">Cancellation requested. Paid access continues through the current period.</p>}
    {owner && !cancelled && data?.subscription && !data.subscription.cancelScheduled &&
      ["active","on_hold","past_due","paused"].includes(data.subscription.status) &&
      <form className="stack" onSubmit={cancel}>
        <label className="field">Cancellation reason<input name="reason" required maxLength={300} /></label>
        <div><button className="btn outline smallbtn" disabled={busy}>Schedule cancellation at period end</button></div>
      </form>}
    {status}
  </section>;
}

export function BillingOperations() {
  const [data,setData] = useState<{incidents:BillingIncident[];audit:BillingAudit[]}>();
  const {busy,run,status}=useBillingAction();
  return <section className="card stack">
    <h3>Dodo TEST billing operations</h3>
    <div><button className="btn outline smallbtn" disabled={busy} onClick={()=>void run(async ()=>{
      const [incidents,audit]=await Promise.all([billingIncidents(),billingAudit()]);
      setData({incidents,audit});
    })}>Load webhook failures and audit history</button></div>
    {data && <>
      <h4>Webhook failures</h4>
      {data.incidents.length===0 && <p>No webhook failures recorded.</p>}
      {data.incidents.map((item)=><p className="small" key={item.id}>
        {new Date(item.received_at).toLocaleString()} · {item.type} · {item.sanitized_error_code ?? "PAYLOAD_MISMATCH"} · {item.tries} attempts
      </p>)}
      <h4>Audit history</h4>
      {data.audit.map((item)=><p className="small" key={item.id}>
        {new Date(item.occurred_at).toLocaleString()} · {item.action.replaceAll("_"," ")} · {item.resource_kind}
      </p>)}
    </>}
    {status}
  </section>;
}
