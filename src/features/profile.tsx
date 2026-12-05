import { useEffect, useRef, useState, type FormEvent } from "react";
import { header } from "../components/ui";
import { readAccount, readData, type WorkspaceAccount } from "../services/supabase/account";
import { supabase } from "../services/supabase/client";
import type { Json } from "../services/supabase/database";
import { transportApiError } from "../services/supabase/apiError";
import { BillingControls } from "./BillingControls";
import { isDodoTestOrigin } from "../services/supabase/dodoTestOrigin";

export function ProfilePage({ account, onAccount, onReload, onSignOut }: {
  account: WorkspaceAccount;
  onAccount: (account: WorkspaceAccount) => void;
  onReload: () => void;
  onSignOut: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [deletion, setDeletion] = useState(false);
  const [dirty, setDirty] = useState(false);
  const pending = useRef<{ patch: Json; revision: number; id: string } | null>(null);
  const { profile, access } = account;
  const name = profile.display_name || "Your account";
  const initials = profile.display_name.split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 2).toUpperCase();
  const planName = access.plan === "premium" ? "Premium" : "Free";

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save(patch?: Json) {
    if (saving || !supabase) return;
    if (patch && pending.current) return;
    if (patch) pending.current = { patch, revision: profile.revision, id: crypto.randomUUID() };
    const operation = pending.current;
    if (!operation) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await supabase.rpc("update_profile", {
        patch: operation.patch, expected_revision: operation.revision, request_id: operation.id,
      });
      if (result.error) {
        const failure = transportApiError(result.status);
        if (!failure.retryable) pending.current = null;
        setError(failure.message);
        return;
      }
      pending.current = null;
      onAccount(readAccount(result.data, account.id));
      setDirty(false);
      setNotice("Profile saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    function optionalNumber(name: string) {
      const value = fields.get(name);
      return value ? Number(value) : null;
    }
    void save({
      display_name: String(fields.get("name") ?? "").trim(),
      exam_date: String(fields.get("date") ?? "") || null,
      daily_goal: Number(fields.get("goal")),
      raw_goal_correct: optionalNumber("correct"),
      raw_goal_total: optionalNumber("total"),
      ...(profile.timezone ? { timezone: String(fields.get("timezone") ?? "").trim() } : {}),
    });
  }

  async function requestData(remove: boolean) {
    if (!supabase || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    const request_id = crypto.randomUUID();
    try {
      const response = remove
        ? await supabase.rpc("request_delete", { request_id, confirmed: true })
        : await supabase.rpc("request_export", { request_id });
      if (response.error) throw transportApiError(response.status);
      readData(response.data);
      setNotice(remove ? "Deletion was requested for review." : "An export request is now pending.");
      setDeletion(false);
      if (remove) onReload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be completed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="wrap account-studio">
      {header("Account settings", "Profile", "Personalize your preparation.")}
      <div className="main-split">
        <div className="card">
          <div className="row">
            <div className="iconbox blue" style={{ width: "54px", height: "54px", fontSize: "22px" }}>
              {initials || "N."}
            </div>
            <div>
              <h2>{name}</h2>
              <p className="small muted">{planName} plan</p>
            </div>
          </div>
          <div className="line" />
          <form key={profile.revision} className="stack" onSubmit={submit} onChange={() => setDirty(true)} onReset={() => setDirty(false)}>
            <label className="field">
              <span>Display name</span>
              <input name="name" required maxLength={70} defaultValue={profile.display_name} />
            </label>
            <div className="grid2">
              <label className="field">
                <span>Exam date</span>
                <input name="date" type="date" defaultValue={profile.exam_date ?? ""} />
              </label>
              <label className="field">
                <span>Daily question goal</span>
                <input name="goal" type="number" min={1} max={200} defaultValue={profile.daily_goal} required />
              </label>
            </div>
            {profile.timezone && <label className="field">
              <span>Time zone</span>
              <input name="timezone" defaultValue={profile.timezone} list="profile-timezones" maxLength={63} required />
              <datalist id="profile-timezones">
                {Intl.supportedValuesOf?.("timeZone").map((zone) => <option key={zone} value={zone} />)}
                <option value="Asia/Almaty" /><option value="Asia/Qyzylorda" /><option value="UTC" />
              </datalist>
            </label>}
            <div className="grid2">
              <label className="field">
                <span>Target correct answers</span>
                <input name="correct" type="number" min={0} max={60} defaultValue={profile.raw_goal_correct ?? ""} />
              </label>
              <label className="field">
                <span>Target total questions</span>
                <input name="total" type="number" min={1} max={60} defaultValue={profile.raw_goal_total ?? ""} />
              </label>
            </div>
            <div className="row wraprow"><button className="btn primary" disabled={saving || !!pending.current}>
              {saving ? "Saving…" : "Save changes"}
            </button>{dirty && <button type="reset" className="btn outline" disabled={saving || !!pending.current}>Discard edits</button>}</div>
          </form>
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
          {error && <div className="row wraprow">
            {pending.current && <button className="btn outline" disabled={saving} onClick={() => void save()}>Retry save</button>}
            <button className="btn outline" disabled={saving} onClick={() => {
              pending.current = null;
              setError("");
              setDirty(false);
              onReload();
            }}>Reload profile</button>
          </div>}
        </div>
        <div className="stack">
          <div className="card">
            <div className="row between">
              <div><h3>Dark mode</h3><p className="small muted">Adjust your workspace appearance.</p></div>
              <button className="switch" role="switch" aria-checked={profile.dark_theme} aria-label="Dark mode"
                disabled={saving || dirty || !!pending.current} onClick={() => void save({ dark_theme: !profile.dark_theme })}>
                <span className="switchTrack" />
              </button>
            </div>
            {dirty && <p className="small muted">Save or discard profile edits to change appearance.</p>}
          </div>
          <div className="card">
            <h3>Your access</h3>
            <p className="small muted">{planName} plan</p>
            {access.paidThrough && <p className="small muted">Access through {new Date(access.paidThrough).toLocaleDateString()}.</p>}
            <ul>
              {access.features.filter((feature) => feature.limit !== null).map((feature) => (
                <li key={feature.code} className="small">
                  {feature.code.replaceAll("_", " ")}: {feature.used ?? 0} of {feature.limit} used
                  {feature.resetAt && ` · resets ${new Date(feature.resetAt).toLocaleString()}`}
                </li>
              ))}
            </ul>
            {isDodoTestOrigin(window.location.origin) && <BillingControls refresh={onReload} />}
          </div>
          <div className="card stack">
            <h3>Data and progress</h3>
            <p className="small muted">Request a copy of your account data or ask for its deletion.</p>
            <div className="row wraprow">
              <button className="btn outline" disabled={saving} onClick={() => void requestData(false)}>Request export</button>
              <button className="btn outline" disabled={saving} onClick={() => setDeletion(true)}>Request deletion</button>
            </div>
            {deletion && (
              <>
                <p role="status">You will lose workspace access while the deletion request is reviewed.</p>
                <div className="row wraprow">
                  <button className="btn danger" disabled={saving} onClick={() => void requestData(true)}>Confirm deletion request</button>
                  <button className="btn outline" onClick={() => setDeletion(false)}>Cancel</button>
                </div>
              </>
            )}
          </div>
          <div>
            <button className="btn outline" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </div>
    </div>
  );
}
