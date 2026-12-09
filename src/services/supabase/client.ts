/// <reference types="vite/client" />
import { AuthApiError, createClient, type Session } from "@supabase/supabase-js";
import type { Database } from "./database";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const parsed = typeof url === "string" ? URL.parse(url) : null;

export const supabase = parsed && ["http:", "https:"].includes(parsed.protocol) &&
  typeof key === "string" && key.startsWith("sb_publishable_")
  ? createClient<Database, "nuet_api">(url, key, {
      db: { schema: "nuet_api" },
      auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true },
      global: {
        fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
      },
    })
  : null;

export function authRedirect() {
  const origin = window.location.origin;
  const configured = import.meta.env.VITE_PUBLIC_APP_URL;
  if (configured && new URL(configured).origin !== origin) {
    throw new Error("Sign-in is unavailable on this address.");
  }
  return new URL("/workspace/auth/callback", origin).href;
}

export async function verifyEmailChangeOrSignup(type: "signup" | "email_change", tokenHash: string) {
  const verifier = createClient(parsed.href, key, {
    auth: { storageKey: "nuethub-email-confirmation", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await verifier.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) throw error;
  if (data.session) await verifier.auth.signOut({ scope: "local" });
}

export async function updateRecoveryPassword(session: Session, password: string) {
  // Keep the verified recovery session even if the active tab switches accounts.
  const response = await fetch(new URL("/auth/v1/user", parsed), {
    method: "PUT", redirect: "error", cache: "no-store",
    headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.ok && body.id === session.user.id) return null;
  return new AuthApiError(response.status === 429 ? "Too many requests." : "Could not update your password. Choose a different password or request a new link.",
    response.status, body.code ?? body.error_code);
}
