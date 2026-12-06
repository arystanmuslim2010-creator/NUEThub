import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { App } from "./App";
import { BrandImage } from "../components/BrandImage";
import { DiamondField } from "../landing/DiamondField";
import { AuthEntry } from "./AuthEntry";
import { PublicAppearance } from "./PublicAppearance";
import { readAccount, type WorkspaceAccount } from "../services/supabase/account";
import { supabase } from "../services/supabase/client";
import { transportApiError } from "../services/supabase/apiError";
import { callbackPath, navigateWorkspace, takeAuthDestination, type WorkspaceRoute } from "./workspaceRoutes";

export function WorkspaceEntry({ route, address }: { route: WorkspaceRoute; address: string }) {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);
  const [callbackError, setCallbackError] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [loadingCallback, setLoadingCallback] = useState(window.location.pathname === callbackPath);
  const [account, setAccount] = useState<WorkspaceAccount | null>(null);
  const [entryError, setEntryError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [motionPaused, setMotionPaused] = useState(false);
  const bootstrap = useRef<{ actor: string; id: string } | null>(null);
  const callback = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setLoadingCallback(false);
      return;
    }
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      setSession(next);
      if (!next) setAccount(null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client || !loadingCallback || callback.current) return;
    const query = new URLSearchParams(window.location.search);
    const code = query.get("code");
    const passwordRecovery = query.get("flow") === "recovery";
    if (passwordRecovery && code) setRecovery(true);
    navigateWorkspace(takeAuthDestination(passwordRecovery), true);
    callback.current = (async () => {
      try {
        if (!code) throw new Error();
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) throw error;
      } catch {
        setRecovery(false);
        setCallbackError("This sign-in link is invalid or expired. Request a new link.");
      } finally {
        setLoadingCallback(false);
      }
    })();
  }, [loadingCallback]);

  useEffect(() => {
    const client = supabase;
    const actor = session?.user.id;
    if (!client || !actor || recovery || loadingCallback) return;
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
  }, [session?.user.id, session?.access_token, recovery, loadingCallback, attempt]);

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) setEntryError("Could not sign out. Try again.");
  }

  const pending = loadingCallback || session === undefined;
  if (account && account.id === session?.user.id && !recovery && !pending) {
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
        {pending ? <div className="wrap"><p role="status">Checking your session…</p></div>
          : recovery || !session ? (
            <AuthEntry key={callbackError} recovery={recovery} onRecovered={() => setRecovery(false)}
              callbackError={callbackError} />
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
