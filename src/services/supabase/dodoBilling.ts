import { FunctionsHttpError } from "@supabase/supabase-js";
import { readData } from "./account";
import { ApiError } from "./apiError";
import { supabase } from "./client";
import { rpc } from "./rpc";

export type BillingView = {
  enabled: boolean;
  checkout: { state: string; id: string } | null;
  subscription: { status: string; paidThrough: string | null; nextBilling: string | null; cancelScheduled: boolean; accessState: string } | null;
  payments: { external_ref: string; state: string; currency: string; amount_minor: number; refund_amount_minor: number; paid_at: string }[];
};
export type BillingIncident = { id: string; type: string; processing_state: string; tries: number; sanitized_error_code: string | null; received_at: string };
export type BillingAudit = { id: string; action: string; resource_kind: string; occurred_at: string };
type Action = { action: "quote" | "refresh" | "cancel" | "portal" } | { action: "checkout"; requestId: string }
  | { action: "owner_cancel"; target: string; reason: string };

export async function myBilling(signal?: AbortSignal): Promise<BillingView> {
  return await rpc("dodo_my_billing", {}, signal) as unknown as BillingView;
}

export async function studentBilling(target: string, purpose: string): Promise<BillingView> {
  return await rpc("dodo_admin_billing", {target,purpose}) as unknown as BillingView;
}

export async function billingIncidents(): Promise<BillingIncident[]> {
  return await rpc("dodo_webhook_failures", {}) as unknown as BillingIncident[];
}

export async function billingAudit(): Promise<BillingAudit[]> {
  return await rpc("dodo_billing_audit", {}) as unknown as BillingAudit[];
}

export async function actOnBilling(action: Action) {
  if (!supabase) throw new ApiError("TEMPORARY_UNAVAILABLE");
  const result = await supabase.functions.invoke("billing-dodo", {body:action});
  if (result.error instanceof FunctionsHttpError) return readData(await result.error.context.json()) as Record<string, unknown>;
  if (result.error) throw new ApiError("TEMPORARY_UNAVAILABLE");
  return readData(result.data) as Record<string, unknown>;
}

export function testHostedUrl(value: unknown, portal = false) {
  if (typeof value !== "string") return null;
  const url = URL.parse(value);
  const checkout = "https://test.checkout.dodopayments.com";
  const portals = ["https://test.customer.dodopayments.com","https://test.portal.dodopayments.com"];
  return url && !url.username && !url.password && (url.origin === checkout || (portal && portals.includes(url.origin))) ? url.href : null;
}
