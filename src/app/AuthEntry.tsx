import { useState, type FormEvent } from "react";
import { isAuthApiError, type Session } from "@supabase/supabase-js";
import { authRedirect, supabase, updateRecoveryPassword } from "../services/supabase/client";
import { rememberAuthDestination } from "./workspaceRoutes";

type AuthMode = "login" | "signup" | "reset" | "resend" | "recovery";

const headings: Record<AuthMode, string> = {
  login: "Sign in",
  signup: "Create your account",
  reset: "Reset your password",
  resend: "Resend confirmation",
  recovery: "Choose a new password",
};

export function AuthEntry({ recovery, onRecovered, callbackError, initialMode = "login", initialNotice = "", currentRecovery }: {
  recovery: boolean;
  onRecovered: () => void;
  callbackError: string;
  initialMode?: "login" | "resend";
  initialNotice?: string;
  currentRecovery?: () => Promise<Session | null>;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [emailAddress, setEmailAddress] = useState("");
  const [offerResend, setOfferResend] = useState(Boolean(callbackError));
  const [notice, setNotice] = useState(initialNotice);
  const [error, setError] = useState(callbackError);
  const [busy, setBusy] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [verificationFactor, setVerificationFactor] = useState<string | null>(null);
  const action = recovery ? "recovery" : mode;
  const showPassword = action !== "reset" && action !== "resend";

  function changeMode(nextMode: AuthMode) {
    setMode(nextMode);
    setNotice("");
    setError("");
    setPasswordVisible(false);
  }

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setNotice("");
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      if (isAuthApiError(cause) && (cause.status === 429 || cause.code === "over_email_send_rate_limit")) {
        setError(cause.code === "over_email_send_rate_limit"
          ? "The email sending limit was reached. Wait before requesting another email."
          : "Too many requests. Wait a moment and try again.");
      } else if (isAuthApiError(cause) && cause.code === "email_not_confirmed") {
        setOfferResend(true);
        setError("Confirm your email before signing in. You can request a new confirmation link.");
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
    if (email) setEmailAddress(email);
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
          setOfferResend(true);
          setNotice("Check your email for the confirmation link.");
          break;
        }
        case "resend": {
          rememberAuthDestination();
          const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: authRedirect() } });
          if (error) throw error;
          setNotice("If this address still needs confirmation, a new link is on its way.");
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
            if (!await currentRecovery?.()) throw new Error("Your recovery session has changed. Request a new recovery link.");
            const { error } = await client.auth.mfa.challengeAndVerify({ factorId: verificationFactor, code: otp });
            if (error) throw new Error("That verification code could not be accepted.");
            setVerificationFactor(null);
          }
          const session = await currentRecovery?.();
          if (!session) throw new Error("Your recovery session has changed. Request a new recovery link.");
          const error = await updateRecoveryPassword(session, password);
          if (error?.code === "insufficient_aal") {
            if (!await currentRecovery?.()) throw new Error("Your recovery session has changed. Request a new recovery link.");
            const factors = await client.auth.mfa.listFactors();
            const totp = factors.data?.totp[0];
            if (!totp) throw new Error("Complete verification with your registered authenticator.");
            setVerificationFactor(totp.id);
            setNotice("Enter an authenticator code before changing your password.");
            return;
          }
          if (error) throw error;
          if (await currentRecovery?.()) {
            const signOut = await client.auth.signOut({ scope: "local" });
            if (signOut.error) throw new Error("Password changed. Sign out and sign in again to continue.");
          }
          onRecovered();
          break;
        }
      }
    });
  }

  return (
    <div className="wrap auth-layout">
      <section className="stack auth-panel" aria-labelledby="auth-title">
        <h1 id="auth-title">{headings[action]}</h1>
        {action === "login" && <p className="muted">Continue your NUET preparation.</p>}
        {!supabase ? <p role="status">Sign-in is temporarily unavailable.</p> : (
          <>
            {action === "login" && <>
              <button className="btn outline auth-google" disabled={busy} onClick={() => {
                void run(async () => {
                  rememberAuthDestination();
                  const { error } = await supabase.auth.signInWithOAuth({
                    provider: "google", options: { redirectTo: authRedirect(), queryParams: { prompt: "select_account" } },
                  });
                  if (error) throw error;
                });
              }}>
                <svg viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.67-.35-3.94H24v7.45h11.01a9.42 9.42 0 0 1-4.09 6.19v5.15h6.63c3.88-3.58 6.06-8.85 6.06-14.85z" />
                  <path fill="#34A853" d="M24 44c5.52 0 10.15-1.83 13.55-4.69l-6.63-5.15c-1.83 1.23-4.17 1.96-6.92 1.96-5.33 0-9.85-3.6-11.47-8.44H5.7v5.32C9.08 39.7 16 44 24 44z" />
                  <path fill="#FBBC05" d="M12.53 27.68a12 12 0 0 1 0-7.36V15H5.7a20 20 0 0 0 0 18z" />
                  <path fill="#EA4335" d="M24 11.88c3 0 5.69 1.03 7.81 3.05l5.86-5.86C34.14 5.78 29.52 4 24 4 16 4 9.08 8.3 5.7 15l6.83 5.32C14.15 15.48 18.67 11.88 24 11.88z" />
                </svg>
                Continue with Google
              </button>
              <p className="auth-divider"><span>or use email</span></p>
            </>}
            <form className="stack" key={action} onSubmit={submit}>
              {!recovery && (
                <label className="field">
                  <span>Email</span>
                  <input name="email" type="email" autoComplete="email" placeholder="student@example.com" defaultValue={emailAddress} required />
                </label>
              )}
              {showPassword && (
                <div className="field">
                  <div className="auth-label-row">
                    <label htmlFor="auth-password">{recovery ? "New password" : "Password"}</label>
                    {action === "login" && <button className="auth-link" type="button" disabled={busy}
                      onClick={() => changeMode("reset")}>Forgot password?</button>}
                  </div>
                  <div className="auth-password-wrap">
                    <input id="auth-password" name="password" type={passwordVisible ? "text" : "password"} required
                      minLength={action === "login" ? undefined : 8}
                      placeholder={action === "login" ? "Enter your password" : "At least 8 characters"}
                      autoComplete={action === "login" ? "current-password" : "new-password"} />
                    <button className="auth-password-toggle" type="button" aria-label={passwordVisible ? "Hide password" : "Show password"}
                      onClick={() => setPasswordVisible(!passwordVisible)}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                        <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" />
                        <circle cx="12" cy="12" r="2.5" />
                        {passwordVisible && <path d="m4 4 16 16" />}
                      </svg>
                    </button>
                  </div>
                </div>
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
              <p className="auth-mode-switch">
                {action === "login" ? "New to NUEThub? " : "Already have an account? "}
                <button className="auth-link" type="button" disabled={busy}
                  onClick={() => changeMode(action === "login" ? "signup" : "login")}>
                  {action === "login" ? "Create an account" : "Sign in"}
                </button>
              </p>
            )}
            {!recovery && action !== "resend" && offerResend && <div>
              <button className="auth-link" type="button" disabled={busy} onClick={() => changeMode("resend")}>Resend confirmation</button>
            </div>}
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
