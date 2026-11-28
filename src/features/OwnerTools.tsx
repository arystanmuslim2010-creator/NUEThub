import { useRef, useState, type FormEvent } from "react";
import { readData } from "../services/supabase/account";
import { transportApiError } from "../services/supabase/apiError";
import { supabase } from "../services/supabase/client";

const idPattern = "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";

export function OwnerTools() {
  const [factor, setFactor] = useState<{ id: string; qr?: string } | null>(null);
  const [mode, setMode] = useState<"grant" | "revoke">("grant");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  const client = supabase;
  if (!client) return null;

  async function perform(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The operation could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  function prepareVerification() {
    void perform(async () => {
      const factors = await client.auth.mfa.listFactors();
      if (factors.error) throw new Error("Could not load your authenticator.");
      const existing = factors.data.totp[0];
      if (existing) {
        setFactor({ id: existing.id });
        return;
      }
      const enrollment = await client.auth.mfa.enroll({ factorType: "totp" });
      if (enrollment.error) throw new Error("Could not set up your authenticator.");
      setFactor({ id: enrollment.data.id, qr: enrollment.data.totp.qr_code });
    });
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factor) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
    void perform(async () => {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (error) throw new Error("That verification code could not be accepted.");
      setFactor(null);
      setMessage("Verification complete. Privileged changes require recent verification.");
    });
  }

  function changeGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const target = String(fields.get("target") ?? "");
    const reason = String(fields.get("reason") ?? "").trim();
    const expires = String(fields.get("expires") ?? "");
    const payload = JSON.stringify({ mode, target, reason, expires });
    if (request.current?.key !== payload) request.current = { key: payload, id: crypto.randomUUID() };
    const request_id = request.current.id;
    void perform(async () => {
      const response = mode === "grant"
        ? await client.rpc("admin_grant_access", {
          target, valid_until: new Date(expires).toISOString(), reason, request_id,
        })
        : await client.rpc("admin_revoke_grant", { grant_id: target, reason, request_id });
      if (response.error) throw transportApiError(response.status);
      const data = readData(response.data);
      request.current = null;
      const id = data && typeof data === "object" && !Array.isArray(data) ? data.grantId : undefined;
      setMessage(mode === "grant" && typeof id === "string" ? `Access grant created · ${id}` : "Access grant revoked.");
    });
  }

  return (
    <section className="card stack">
      <h2>Manual access grants</h2>
      {!factor && <div><button className="btn outline" disabled={busy} onClick={prepareVerification}>Verify with authenticator</button></div>}
      {factor && (
        <form className="stack" onSubmit={verify}>
          {factor.qr && <img src={factor.qr} width={144} height={144} alt="Scan this code with your authenticator app" />}
          <label className="field"><span>Authenticator code</span>
            <input name="code" required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" />
          </label>
          <div><button className="btn primary" disabled={busy}>Verify</button></div>
        </form>
      )}
      <form key={mode} className="stack" onSubmit={changeGrant}>
        <label className="field"><span>Action</span>
          <select value={mode} onChange={(event) => setMode(event.target.value === "revoke" ? "revoke" : "grant")}>
            <option value="grant">Grant access</option><option value="revoke">Revoke a grant</option>
          </select>
        </label>
        <label className="field"><span>{mode === "grant" ? "Account ID" : "Grant ID"}</span>
          <input name="target" required pattern={idPattern} />
        </label>
        {mode === "grant" && <label className="field"><span>Expires at</span><input name="expires" type="datetime-local" required /></label>}
        <label className="field"><span>Reason</span><textarea name="reason" required maxLength={300} /></label>
        <div><button className="btn primary" disabled={busy}>{mode === "grant" ? "Grant access" : "Revoke access"}</button></div>
      </form>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
