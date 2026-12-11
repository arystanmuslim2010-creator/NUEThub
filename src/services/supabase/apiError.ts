export type ApiErrorCode =
  | "UNAUTHENTICATED" | "EMAIL_UNVERIFIED" | "ACCOUNT_SUSPENDED" | "PERMISSION_DENIED"
  | "PLAN_REQUIRED" | "NOT_FOUND" | "QUOTA_EXCEEDED" | "TOO_MANY_REQUESTS" | "FREE_PREVIEW_REQUIRED"
  | "REVISION_CONFLICT" | "IDEMPOTENCY_CONFLICT" | "VALIDATION_ERROR"
  | "ACTIVE_SESSION" | "INSUFFICIENT_POOL" | "SESSION_CLOSED" | "ALREADY_CHECKED" | "CONFIRM_UNANSWERED"
  | "PREREQUISITE_REQUIRED" | "SECTION_CLOSED" | "REASON_REQUIRED"
  | "MFA_REQUIRED" | "SESSION_MFA_REQUIRED" | "SUPPORT_MFA_REQUIRED" | "PAYMENT_NOT_CONFIGURED" | "TEMPORARY_UNAVAILABLE"
  | "ACTIVE_SUBSCRIPTION" | "PROVIDER_UNAVAILABLE" | "BILLING_OFFER_MISMATCH" | "PROVIDER_REJECTED";

const messages: Record<ApiErrorCode, string> = {
  UNAUTHENTICATED: "Sign in again to continue.",
  EMAIL_UNVERIFIED: "Confirm your email to continue.",
  ACCOUNT_SUSPENDED: "This account cannot access the workspace.",
  PERMISSION_DENIED: "You do not have permission to do that.",
  PLAN_REQUIRED: "Your plan does not include this feature.",
  FREE_PREVIEW_REQUIRED: "Publish another Free preview before removing the last available preview.",
  NOT_FOUND: "That record is unavailable.",
  QUOTA_EXCEEDED: "You have reached the limit for this feature.",
  TOO_MANY_REQUESTS: "Too many requests. Wait before trying again.",
  REVISION_CONFLICT: "This record changed elsewhere. Reload it before saving again.",
  IDEMPOTENCY_CONFLICT: "This request was already used with different information.",
  VALIDATION_ERROR: "Check the submitted values and try again.",
  ACTIVE_SESSION: "Resume your open session or confirm that you want to replace it.",
  INSUFFICIENT_POOL: "Fewer questions are available with these settings.",
  SESSION_CLOSED: "This practice session is closed.",
  ALREADY_CHECKED: "This answer has already been checked.",
  CONFIRM_UNANSWERED: "Confirm that you want to finish with unanswered questions.",
  PREREQUISITE_REQUIRED: "Complete the previous stage first.",
  SECTION_CLOSED: "This section is closed. Reload the saved exam state.",
  MFA_REQUIRED: "Complete recent verification to continue.",
  SESSION_MFA_REQUIRED: "Verify your admin session once to publish. To set up an authenticator, open Admin → Settings → Security.",
  SUPPORT_MFA_REQUIRED: "Verify your admin session to open student support.",
  REASON_REQUIRED: "Enter a reason under Advanced Settings for this change.",
  PAYMENT_NOT_CONFIGURED: "Checkout is unavailable.",
  ACTIVE_SUBSCRIPTION: "A subscription is already in progress or active.",
  PROVIDER_UNAVAILABLE: "The payment provider is temporarily unavailable. Check your billing status before retrying.",
  BILLING_OFFER_MISMATCH: "The provider price could not be confirmed. Checkout is unavailable.",
  PROVIDER_REJECTED: "The payment provider rejected this request.",
  TEMPORARY_UNAVAILABLE: "The workspace is temporarily unavailable. Try again.",
};

export class ApiError extends Error {
  constructor(readonly code: ApiErrorCode, readonly details: Record<string, unknown> = {}) {
    super(messages[code]);
  }

  get retryable() {
    return this.code === "TEMPORARY_UNAVAILABLE" || this.code === "TOO_MANY_REQUESTS";
  }

  get requiresAuthenticator() {
    return this.code === "SESSION_MFA_REQUIRED" || this.code === "SUPPORT_MFA_REQUIRED" || this.code === "MFA_REQUIRED";
  }
}

export function normalizeApiError(code: unknown, details: Record<string, unknown> = {}) {
  return new ApiError(
    typeof code === "string" && Object.hasOwn(messages, code) ? code as ApiErrorCode : "TEMPORARY_UNAVAILABLE", details,
  );
}

export function transportApiError(status: number) {
  if (status === 401) return new ApiError("UNAUTHENTICATED");
  if (status === 403) return new ApiError("PERMISSION_DENIED");
  if (status === 429) return new ApiError("TOO_MANY_REQUESTS");
  return new ApiError("TEMPORARY_UNAVAILABLE");
}
