import { useEffect, useRef, useState } from "react";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { actOnBilling, myBilling, testHostedUrl, type BillingView } from "../services/supabase/dodoBilling";

const date = (value: string) => new Date(value).toLocaleDateString();
const amount = (minor: number, currency: string) => new Intl.NumberFormat(undefined,{
  style:"currency",currency,maximumFractionDigits:2,
}).format(minor/100);
const open = ["creating","uncertain","pending"];
const subscriptionLabels: Record<string,string> = {
  pending:"Pending subscription",active:"Active subscription",on_hold:"On hold",past_due:"Payment failed",
  paused:"Paused",cancelled:"Cancelled",failed:"Payment failed",expired:"Expired",
};
const checkPayment = "Checking payment with Dodo Payments. Saved access appears when verification is complete.";
const cancelPending = "Cancellation request sent. Paid access remains available through the current period.";
const cancelConfirmed = "Auto-renewal is off. Paid access continues through the current period.";

export function BillingSummary({ data }: { data: BillingView }) {
  const { subscription, payments } = data;
  return <>
    {subscription && <dl className="grid2">
      <div><dt>Subscription</dt><dd>{subscription.cancelScheduled && !["cancelled","expired","failed"].includes(subscription.status)
        ? "Cancellation scheduled" : subscriptionLabels[subscription.status] ?? subscription.status}</dd></div>
      {subscription.paidThrough && <div><dt>Last paid period ends</dt><dd>{date(subscription.paidThrough)}</dd></div>}
      {subscription.nextBilling && subscription.status==="active" && !subscription.cancelScheduled &&
        <div><dt>Next billing date</dt><dd>{date(subscription.nextBilling)}</dd></div>}
      <div><dt>Auto-renewal</dt><dd>{subscription.cancelScheduled || ["cancelled","expired","failed"].includes(subscription.status)
        ? "Off" : "Scheduled by Dodo Payments"}</dd></div>
    </dl>}
    {payments.length>0 && <>
      <h3>Payment history</h3>
      <div className="tablewrap"><table><thead><tr><th>Date</th><th>Payment</th><th>Status</th><th>Refunded</th></tr></thead>
        <tbody>{payments.map((row)=><tr key={row.external_ref}>
          <td>{date(row.paid_at)}</td><td>{amount(row.amount_minor,row.currency)}</td>
          <td>{row.state==="captured" && row.refund_amount_minor>0 ? "Partially refunded" : row.state}</td>
          <td>{row.refund_amount_minor>0 ? amount(row.refund_amount_minor,row.currency) : "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </>;
}

export function BillingControls({ refresh }: { refresh: () => void }) {
  const [data,setData] = useState<BillingView>();
  const [quote,setQuote] = useState<{amountMinor:number;currency:string;checkoutReady:boolean}>();
  const [quoteError,setQuoteError] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [cancel,setCancel] = useState(false);
  const pending = useRef(false);
  const request = useRef<string>(undefined);
  const returning = useRef(new URLSearchParams(window.location.search).get("billing")==="return");

  useEffect(()=>{
    const stop = new AbortController();
    myBilling(stop.signal).then((view)=>{
      if (stop.signal.aborted || !view.enabled) return;
      setData(view);
      actOnBilling({action:"quote"}).then((value)=>{
        if (!stop.signal.aborted && value.currency==="KZT" && typeof value.amountMinor==="number" && typeof value.checkoutReady==="boolean")
          setQuote({currency:value.currency,amountMinor:value.amountMinor,checkoutReady:value.checkoutReady});
      }).catch((cause)=>{ if (!stop.signal.aborted) setQuoteError(cause.message); });
      if (returning.current) {
        returning.current=false;
        setNotice(checkPayment);
        actOnBilling({action:"refresh"}).catch((cause)=>{ if (!stop.signal.aborted) setError(cause.message); });
      }
    }).catch(()=>{});
    return ()=>stop.abort();
  },[]);

  const state=data?.checkout?.state;
  const processing=open.includes(state) || notice===checkPayment || notice===cancelPending;
  useEffect(()=>{
    if (!processing) return;
    const stop = new AbortController();
    let timer: number;
    async function readStatus() {
      try {
        const view = await myBilling(stop.signal);
        if (stop.signal.aborted) return;
        setData(view);
        if (notice===cancelPending && view.subscription?.cancelScheduled) {
          setNotice(cancelConfirmed);
        } else if ((notice===checkPayment || open.includes(state)) && !open.includes(view.checkout?.state)) {
          if (view.payments[0]?.state==="failed") {
            setNotice("The last TEST payment failed. You can check or resume checkout.");
          } else if (view.subscription?.accessState==="active" && view.payments.some((p)=>p.state==="captured")) {
            setNotice("TEST payment verified.");
          } else {
            setNotice("Billing status is up to date.");
          }
          refresh();
        }
      } catch {
        // A later check can recover from a temporary interruption.
      } finally {
        if (!stop.signal.aborted) timer = window.setTimeout(readStatus,6000);
      }
    }
    timer = window.setTimeout(readStatus,6000);
    return ()=>{stop.abort(); window.clearTimeout(timer);};
  },[processing,notice,refresh,state]);

  if (!data?.enabled) return null;
  const subscription = data.subscription;
  const manage = subscription && ["active","on_hold","past_due","paused"].includes(subscription.status);
  const active = manage || subscription?.status==="pending" ||
    (subscription?.paidThrough && Date.parse(subscription.paidThrough)>Date.now() && subscription.accessState!=="revoked");

  async function perform(action: "checkout"|"portal"|"cancel"|"refresh") {
    if (pending.current) return;
    pending.current=true;setBusy(true);setError("");
    try {
      if (action==="checkout") request.current ??= crypto.randomUUID();
      const result=await actOnBilling(action==="checkout" ? {action,requestId:request.current} : {action});
      const hosted=testHostedUrl(result.url,action==="portal");
      if (hosted) { window.location.assign(hosted); return; }
      if (action==="portal") throw new Error("The TEST customer portal is unavailable.");
      if (action==="cancel") setCancel(false);
      setNotice(action==="cancel" ? cancelPending : checkPayment);
      setData(await myBilling());
      refresh();
    } catch(cause) {
      if (action==="checkout" && (cause.code==="PROVIDER_REJECTED" || cause.code==="VALIDATION_ERROR")) request.current=undefined;
      setError(cause instanceof Error ? cause.message : "Billing is temporarily unavailable.");
    } finally { pending.current=false;setBusy(false); }
  }

  return <div className="stack">
    <h3>NUEThub Premium · TEST</h3>
    {quote ? <p>{amount(quote.amountMinor,quote.currency)} per calendar month, tax included. No trial.</p> :
      <p className="muted">{quoteError || "Checking the TEST offer…"}</p>}
    <p className="small muted">Free includes limited practice, a mock preview and 5-minute Vocabulary.
      Premium includes the full catalogue, custom mocks, 10-minute Vocabulary and expanded analytics.</p>
    <BillingSummary data={data} />
    {state==="uncertain" || state==="creating" ? <p role="status">Checkout is being verified. Check the saved status before starting again.</p> : null}
    {data.payments[0]?.state==="failed" && <p className="notice">The latest TEST payment failed.</p>}
    {quote && !quote.checkoutReady && <p className="notice">TEST checkout is awaiting webhook configuration.</p>}
    <div className="row wraprow">
      {!active && quote?.checkoutReady && !["creating","uncertain"].includes(state) &&
        <button className="btn primary" disabled={busy} onClick={()=>void perform("checkout")}>
          {state==="pending" ? "Resume TEST checkout" : "Upgrade to Premium · TEST"}
        </button>}
      {manage && <button className="btn outline" disabled={busy} onClick={()=>void perform("portal")}>Manage payment method</button>}
      {manage && !subscription.cancelScheduled &&
        <button className="btn outline" disabled={busy} onClick={()=>setCancel(true)}>Cancel subscription</button>}
      <button className="btn outline" disabled={busy} onClick={()=>void perform("refresh")}>Check payment status</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {cancel && <WorkspaceDialog title="Cancel TEST subscription" onClose={()=>setCancel(false)} busy={busy}>
      <p>Turn off renewal and keep access through the end of the paid period.</p>
      <div className="row wraprow">
        <button className="btn outline" disabled={busy} onClick={()=>setCancel(false)}>Keep subscription</button>
        <button className="btn primary" disabled={busy} onClick={()=>void perform("cancel")}>Cancel at period end</button>
      </div>
    </WorkspaceDialog>}
  </div>;
}
