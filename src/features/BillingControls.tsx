import { useEffect, useRef, useState } from "react";
import { readData } from "../services/supabase/account";
import { supabase } from "../services/supabase/client";

type Offer = { id: string; version: number };

export function BillingControls({ refresh }: { refresh: () => void }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<string | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const controller = new AbortController();
    async function loadOffer() {
      const result = await client.rpc("test_billing_offer").abortSignal(controller.signal);
      if (result.error || controller.signal.aborted) return;
      const data = readData(result.data);
      if (data && typeof data === "object" && !Array.isArray(data) && data.test === true &&
        typeof data.id === "string" && typeof data.version === "number") {
        setOffer({ id: data.id, version: data.version });
      }
    }
    void loadOffer().catch(() => {});
    return () => controller.abort();
  }, []);

  if (!offer || !supabase) return null;
  const client = supabase;
  const billingOffer = offer;

  async function checkout() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    request.current ??= crypto.randomUUID();
    try {
      const result = await client.functions.invoke("billing-checkout", {
        body: { offer_id: billingOffer.id, expected_offer_version: billingOffer.version, request_id: request.current },
      });
      if (result.error) throw result.error;
      const data = readData(result.data);
      if (!data || typeof data !== "object" || Array.isArray(data) || data.test !== true) throw new Error();
      setPending(true);
      setMessage("TEST checkout created. Access changes after the signed event is verified.");
    } catch {
      setMessage("TEST checkout could not be confirmed. Retry to keep the same request.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    try {
      const result = await client.rpc("billing_status");
      if (result.error) throw result.error;
      const status = readData(result.data);
      if (!status || typeof status !== "object" || Array.isArray(status)) throw new Error();
      if (status.state === "active") {
        setMessage("TEST checkout verified.");
      } else if (status.state === "failed" || status.state === "expired") {
        setMessage("TEST checkout has ended.");
        setPending(false);
        request.current = null;
      } else {
        setMessage("TEST checkout is pending verification.");
      }
      refresh();
    } catch {
      setMessage("TEST status is unavailable. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <p className="small muted">TEST billing · No real payment</p>
      <div><button className="btn outline" disabled={busy} onClick={pending ? verify : checkout}>
        {pending ? "Check TEST status" : "Start TEST checkout"}
      </button></div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
