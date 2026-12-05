import { useState, type FormEvent } from "react";
import { isAuthApiError } from "@supabase/supabase-js";
import { authRedirect, supabase } from "../services/supabase/client";
import { rememberAuthDestination } from "./workspaceRoutes";

type AuthMode = "login" | "signup" | "reset" | "recovery";

const headings: Record<AuthMode, string> = {
  login: "Sign in",
  signup: "Create your account",
  reset: "Reset your password",
  recovery: "Choose a new password",
};

export function AuthEntry({ recovery, onRecovered, callbackError }: {
  recovery: boolean;
  onRecovered: () => void;
  callbackError: string;
}) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(callbackError);
  const [busy, setBusy] = useState(false);
  const [verificationFactor, setVerificationFactor] = useState<string | null>(null);
  const action = recovery ? "recovery" : mode;
  const showPassword = action !== "reset";

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setNotice("");
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      if (isAuthApiError(cause) && cause.code === "over_email_send_rate_limit") {
        setError("The email sending limit was reached. Wait before requesting another email.");
      } else {
        setError(cause instanceof Error ? cause.message : "Sign-in is temporarily unavailable.");
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = supabase;
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const otp = String(form.get("code") ?? "").trim();
    void run(async () => {
      switch (action) {
        case "login": {
          const { error } = await client.auth.signInWithPassword({ email, password });
          if (error) throw error;
          break;
        }
        case "signup": {
          rememberAuthDestination();
          const { error } = await client.auth.signUp({
            email, password, options: { emailRedirectTo: authRedirect() },
          });
          if (error) throw error;
          setNotice("Check your email for the confirmation link.");
          break;
        }
        case "reset": {
          rememberAuthDestination(true);
          const { error } = await client.auth.resetPasswordForEmail(email, {
            redirectTo: authRedirect() + "?flow=recovery",
          });
          if (error) throw error;
          setNotice("If an account exists for this address, a recovery link is on its way.");
          break;
        }
        case "recovery": {
          if (verificationFactor) {
            const { error } = await client.auth.mfa.challengeAndVerify({ factorId: verificationFactor, code: otp });
            if (error) throw new Error("That verification code could not be accepted.");
            setVerificationFactor(null);
          }
          const { error } = await client.auth.updateUser({ password });
          if (error?.code === "insufficient_aal") {
            const factors = await client.auth.mfa.listFactors();
            const totp = factors.data?.totp[0];
            if (!totp) throw new Error("Complete verification with your registered authenticator.");
            setVerificationFactor(totp.id);
            setNotice("Enter an authenticator code before changing your password.");
            return;
          }
          if (error) throw error;
          const signOut = await client.auth.signOut({ scope: "local" });
          if (signOut.error) throw new Error("Password changed. Sign out and sign in again to continue.");
          onRecovered();
          setNotice("Password changed. Sign in again to continue.");
          break;
        }
      }
    });
  }

  return (
    <div className="wrap auth-layout">
      <section className="card stack auth-panel" aria-labelledby="auth-title">
        <h1 id="auth-title">{headings[action]}</h1>
        {action === "login" && <p className="muted">Your NUET preparation workspace</p>}
        {!supabase ? <p role="status">Sign-in is temporarily unavailable.</p> : (
          <>
            {action === "login" && <>
              <button className="btn outline" disabled={busy} onClick={() => {
                void run(async () => {
                  rememberAuthDestination();
                  const { error } = await supabase.auth.signInWithOAuth({
                    provider: "google", options: { redirectTo: authRedirect() },
                  });
                  if (error) throw error;
                });
              }}>Continue with Google</button>
              <p className="auth-divider"><span>or use email</span></p>
            </>}
            <form className="stack" onSubmit={submit}>
              {!recovery && (
                <label className="field">
                  <span>Email</span>
                  <input name="email" type="email" autoComplete="email" required />
                </label>
              )}
              {showPassword && (
                <label className="field">
                  <span>{recovery ? "New password" : "Password"}</span>
                  <input name="password" type="password" required
                    minLength={action === "login" ? undefined : 8}
                    autoComplete={action === "login" ? "current-password" : "new-password"} />
                </label>
              )}
              {recovery && verificationFactor && (
                <label className="field"><span>Authenticator code</span>
                  <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
                </label>
              )}
              <button className="btn primary" type="submit" disabled={busy}>
                {action === "reset" ? "Send recovery link" : headings[action]}
              </button>
            </form>
            {!recovery && (
              <div className="row wraprow">
                {(["login", "signup", "reset"] as const).filter((value) => value !== action).map((value) => (
                  <button key={value} className="btn ghost" type="button" disabled={busy} onClick={() => {
                    setMode(value);
                    setNotice("");
                    setError("");
                  }}>{headings[value]}</button>
                ))}
              </div>
            )}
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
