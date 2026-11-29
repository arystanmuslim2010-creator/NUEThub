import { supabase } from "./client";

export async function prepareAuthenticator(allowEnrollment = false): Promise<{ id: string; qr?: string }> {
  if (!supabase) throw new Error("Sign-in is unavailable.");
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) throw new Error("Could not load your authenticator.");
  const existing = factors.data.totp[0];
  if (existing) return { id: existing.id };
  if (!allowEnrollment) throw new Error("Set up an authenticator in Admin → Settings → Security.");
  const enrollment = await supabase.auth.mfa.enroll({ factorType: "totp" });
  if (enrollment.error) throw new Error("Could not set up your authenticator.");
  return { id: enrollment.data.id, qr: enrollment.data.totp.qr_code };
}

export async function verifyAuthenticator(factorId: string, code: string) {
  if (!supabase) throw new Error("Sign-in is unavailable.");
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw new Error("That verification code could not be accepted.");
}
