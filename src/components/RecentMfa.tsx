import { useState } from "react";
import { prepareAuthenticator, verifyAuthenticator } from "../services/supabase/mfa";
import { btn } from "./ui";

export function RecentMfa({ onVerified, allowEnrollment = false }: { onVerified: () => void; allowEnrollment?: boolean }) {
  const [factor, setFactor] = useState<{ id: string; qr?: string }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Verification failed."); }
    finally { setBusy(false); }
  }
  return <div className="notice stack">
    {!factor ? btn(allowEnrollment ? "Set up or verify authenticator" : "Verify with authenticator",
      () => void run(async () => setFactor(await prepareAuthenticator(allowEnrollment))),
      "outline smallbtn", { type: "button", disabled: busy }) : (
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
        void run(async () => { await verifyAuthenticator(factor.id, code); onVerified(); });
      }}>
        {factor.qr && <img src={factor.qr} width={144} height={144} alt="Scan this code with your authenticator app" />}
        <label className="field">Authenticator code
          <input name="code" required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" /></label>
        {btn("Verify", undefined, "primary smallbtn", { type: "submit", disabled: busy })}
      </form>
    )}
    {error && <p role="alert">{error}</p>}
  </div>;
}
