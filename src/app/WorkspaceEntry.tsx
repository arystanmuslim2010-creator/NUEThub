import { useEffect, useRef, useState } from "react";
import { isAuthApiError, type Session } from "@supabase/supabase-js";
import { App } from "./App";
import { BrandImage } from "../components/BrandImage";
import { DiamondField } from "../landing/DiamondField";
import { AuthEntry } from "./AuthEntry";
import { PublicAppearance } from "./PublicAppearance";
import { readAccount, type WorkspaceAccount } from "../services/supabase/account";
import { supabase, verifyEmailChangeOrSignup } from "../services/supabase/client";
import { transportApiError } from "../services/supabase/apiError";
import { callbackPath, confirmationPath, navigateWorkspace, takeAuthDestination, type WorkspaceRoute } from "./workspaceRoutes";

const recoveryKey = "nuethub:recovery-session";
function emailConfirmation(fragment: string) {
  const params = new URLSearchParams(fragment.slice(1));
  const token = params.get("token_hash");
  const type = params.get("type") ?? "signup";
  const purpose: "signup" | "invite" | "email_change" | null =
    type === "signup" || type === "invite" || type === "email_change" ? type : null;
  return { hash: token && /^[A-Za-z0-9_-]{16,256}$/.test(token) ? token : null, type: purpose };
}

function sessionId(session?: Session | null): string | null {
  try {
    const part = session?.access_token.split(".")[1];
    const id = part && JSON.parse(atob(part.replaceAll("-", "+").replaceAll("_", "/"))).session_id;
    return typeof id === "string" ? id : null;
  } catch { return null; }
}

export function WorkspaceEntry({ route, address }: { route: WorkspaceRoute; address: string }) {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);
  const [callbackError, setCallbackError] = useState("");
  const [recoverySession, setRecoverySession] = useState(() => {
    try { return localStorage.getItem(recoveryKey); } catch { return null; }
  });
  const recovery = Boolean(recoverySession && sessionId(session) === recoverySession);
  const confirmPage = window.location.pathname === confirmationPath;
  const [confirmation, setConfirmation] = useState<{
    hash: string | null;
    type: "signup" | "invite" | "email_change" | null;
    status: "" | "busy" | "done" | "error";
    error: string;
  }>(() => ({ ...emailConfirmation(confirmPage ? window.location.hash : ""), status: "", error: "" }));
  const [resend, setResend] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [loadingCallback, setLoadingCallback] = useState(window.location.pathname === callbackPath);
  const [account, setAccount] = useState<WorkspaceAccount | null>(null);
  const [entryError, setEntryError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [motionPaused, setMotionPaused] = useState(false);
  const bootstrap = useRef<{ actor: string; id: string } | null>(null);
  const callback = useRef<Promise<void> | null>(null);

  function markRecovery(next: Session | null) {
    const id = sessionId(next);
    if (!id) return;
    try { localStorage.setItem(recoveryKey, id); } catch { /* The current tab still tracks recovery. */ }
    setRecoverySession(id);
  }

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setLoadingCallback(false);
      return;
    }
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (event === "PASSWORD_RECOVERY") markRecovery(next);
      setSession(next);
      if (!next) setAccount(null);
    });
    const syncRecovery = (event: StorageEvent) => {
      if (event.key === recoveryKey) setRecoverySession(event.newValue);
    };
    window.addEventListener("storage", syncRecovery);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("storage", syncRecovery);
    };
  }, []);

  useEffect(() => {
    if (!confirmPage || !window.location.hash) return;
    setConfirmation({ ...emailConfirmation(window.location.hash), status: "", error: "" });
    navigateWorkspace(confirmationPath, true);
  }, [address, confirmPage]);

  useEffect(() => {
    const client = supabase;
    if (!client || !loadingCallback || callback.current) return;
    const query = new URLSearchParams(window.location.search);
    const code = query.get("code");
    const passwordRecovery = query.get("flow") === "recovery";
    navigateWorkspace(takeAuthDestination(passwordRecovery), true);
    callback.current = (async () => {
      try {
        if (!code) throw new Error();
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) throw error;
      } catch {
        setCallbackError(passwordRecovery
          ? "This recovery link is invalid or expired. Request a new link from Forgot password?"
          : "This sign-in link is invalid or expired. Sign in again or request a new confirmation link.");
      } finally {
        setLoadingCallback(false);
      }
    })();
  }, [loadingCallback]);

  useEffect(() => {
    const client = supabase;
    const actor = session?.user.id;
    if (!client || !actor || recovery || loadingCallback || confirmPage) return;
    const stop = new AbortController();
    setEntryError("");
    if (bootstrap.current?.actor !== actor) bootstrap.current = { actor, id: crypto.randomUUID() };
    void (async () => {
      try {
        const { data, error, status } = await client.rpc("account_bootstrap", {
          request_id: bootstrap.current.id,
        }).abortSignal(stop.signal);
        if (stop.signal.aborted) return;
        if (error) throw transportApiError(status);
        setAccount(readAccount(data, actor));
      } catch (cause) {
        if (!stop.signal.aborted) {
          setAccount(null);
          setEntryError(cause instanceof Error ? cause.message : "Sign-in is temporarily unavailable.");
        }
      }
    })();
    return () => stop.abort();
  }, [session?.user.id, session?.access_token, recovery, loadingCallback, confirmPage, attempt]);

  function finishRecovery() {
    try {
      if (localStorage.getItem(recoveryKey) === recoverySession) localStorage.removeItem(recoveryKey);
    } catch { /* The current tab can still finish recovery. */ }
    setRecoverySession(null);
    setResend(false);
    setCallbackError("");
    setPasswordChanged(true);
  }

  async function verifyConfirmation() {
    if (!confirmation.hash || !confirmation.type || !supabase || confirmation.status === "busy") return;
    setConfirmation((state) => ({ ...state, status: "busy", error: "" }));
    try {
      if (confirmation.type === "invite") {
        const { data: current, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (current.session) {
          setConfirmation((state) => ({ ...state, status: "", error: "Open this invitation in a signed-out browser window." }));
          return;
        }
        const { data, error } = await supabase.auth.verifyOtp({ type: "invite", token_hash: confirmation.hash });
        if (error || !data.session) throw error ?? new Error("Invitation has no session.");
        markRecovery(data.session);
        navigateWorkspace(takeAuthDestination(false), true);
      } else {
        await verifyEmailChangeOrSignup(confirmation.type, confirmation.hash);
        setConfirmation((state) => ({ ...state, hash: null, status: "done" }));
      }
    } catch (cause) {
      const limited = isAuthApiError(cause) && cause.status === 429;
      setConfirmation((state) => ({ ...state, status: limited ? "" : "error",
        error: limited ? "Too many requests. Wait a moment and try again." : "This confirmation link is invalid or expired. Request a new one." }));
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) setEntryError("Could not sign out. Try again.");
  }

  const pending = loadingCallback || session === undefined;
  const invitation = confirmation.type === "invite";
  const emailChange = confirmation.type === "email_change";
  if (account && account.id === session?.user.id && !recovery && !pending && !confirmPage && !callbackError) {
    return <App key={account.id} account={account} email={session.user.email} route={route} address={address} onSignOut={signOut}
      onAccount={(updated) => {
        setAccount((current) => current?.id === updated.id && current.profile.revision <= updated.profile.revision
          ? updated : current);
      }} onReload={() => setAttempt((value) => value + 1)} error={entryError} />;
  }

  return (
    <div className="auth-shell">
      <DiamondField paused={motionPaused} />
      <div className="auth-veil" aria-hidden="true" />
      <header className="quiet-auth-header">
        <a className="brand" href="/"><BrandImage /></a>
        <div className="row"><PublicAppearance /><a href="/">← Back to home</a></div>
      </header>
      <main id="app" className="page-main">
        {confirmPage ? <div className="wrap auth-layout"><section className="stack auth-panel" aria-labelledby="auth-title">
          <h1 id="auth-title">{emailChange ? "Confirm email change" : invitation ? "Accept your invitation" :
            confirmation.status === "done" ? "Email confirmed" : "Confirm your email"}</h1>
          {confirmation.status === "done" ? <p role="status">{emailChange
            ? "This link was accepted. If you received a link at both addresses, confirm both to finish the change."
            : "Your address is confirmed. Continue to NUEThub."}</p>
            : !confirmation.hash || !confirmation.type || confirmation.error
              ? <p role="alert">{confirmation.error || "This confirmation link is invalid or expired. Request a new one."}</p>
              : <p>{invitation ? "Accept the invitation to set your password." : "Verify that you control this email address."}</p>}
          {confirmation.status === "done" ? <button className="btn primary" onClick={() => navigateWorkspace(takeAuthDestination(false), true)}>Continue</button>
            : confirmation.hash && confirmation.type && confirmation.status !== "error" && <button className="btn primary" disabled={!supabase || confirmation.status === "busy"}
              onClick={() => void verifyConfirmation()}>{confirmation.status === "busy" ? "Confirming…" : invitation ? "Accept invitation" : "Confirm email"}</button>}
          {confirmation.status !== "done" && !invitation && !emailChange && <button className="auth-link" disabled={confirmation.status === "busy"} onClick={() => {
            setResend(true);
            navigateWorkspace(takeAuthDestination(false), true);
          }}>Resend confirmation</button>}
        </section></div>
          : pending ? <div className="wrap"><p role="status">Checking your session…</p></div>
          : callbackError && session && !recovery ? <div className="wrap auth-layout"><section className="stack auth-panel">
            <h1>Could not open this link</h1>
            <p role="alert">{callbackError}</p>
            <button className="btn primary" onClick={() => setCallbackError("")}>Continue to workspace</button>
          </section></div>
          : recovery || !session ? (
            <AuthEntry key={callbackError + (recovery ? recoverySession : "") + String(resend) + String(passwordChanged)}
              recovery={recovery} onRecovered={finishRecovery}
              initialMode={resend ? "resend" : "login"} callbackError={callbackError}
              initialNotice={passwordChanged && !recovery ? "Password changed. Sign in again to continue." : ""} currentRecovery={async () => {
                const { data } = await supabase.auth.getSession();
                return recoverySession && sessionId(data.session) === recoverySession ? data.session : null;
              }} />
          ) : (
            <div className="wrap">
              <p role={entryError ? "alert" : "status"}>{entryError || "Loading your workspace…"}</p>
              {entryError && <div className="row wraprow">
                <button className="btn primary" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
                <button className="btn outline" onClick={signOut}>Sign out</button>
              </div>}
            </div>
          )}
      </main>
      <footer className="quiet-auth-footer">
        <span>NUEThub · Independent NUET preparation</span>
        <button className="auth-link" type="button" aria-pressed={motionPaused}
          onClick={() => setMotionPaused((paused) => !paused)}>{motionPaused ? "Resume motion" : "Pause motion"}</button>
      </footer>
    </div>
  );
}
