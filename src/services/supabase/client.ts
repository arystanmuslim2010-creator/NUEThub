/// <reference types="vite/client" />
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const parsed = typeof url === "string" ? URL.parse(url) : null;

export const supabase = parsed && ["http:", "https:"].includes(parsed.protocol) &&
  typeof key === "string" && key.startsWith("sb_publishable_")
  ? createClient<Database, "nuet_api">(url, key, {
      db: { schema: "nuet_api" },
      auth: { flowType: "pkce", detectSessionInUrl: false },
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
