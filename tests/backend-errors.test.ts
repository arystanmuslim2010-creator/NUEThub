import { describe, expect, it } from "vitest";
import { readAccount, readData } from "../src/services/supabase/account";
import { ApiError, transportApiError } from "../src/services/supabase/apiError";

describe("workspace API boundary", () => {
  it("treats a domain failure in an HTTP-success body as an error", () => {
    expect(() => readData({ ok: false, error: { code: "REVISION_CONFLICT" } }))
      .toThrow(expect.objectContaining({ code: "REVISION_CONFLICT", retryable: false }));
    expect(() => readData({ ok: false, error: { code: "private_stack_trace", message: "internal details" } }))
      .toThrow(expect.objectContaining({ code: "TEMPORARY_UNAVAILABLE", retryable: true }));
  });

  it("classifies auth failures and rate limits from the transport", () => {
    expect(transportApiError(401).code).toBe("UNAUTHENTICATED");
    expect(transportApiError(403).code).toBe("PERMISSION_DENIED");
    expect(transportApiError(429)).toMatchObject({ code: "TOO_MANY_REQUESTS", retryable: true });
    expect(transportApiError(0)).toBeInstanceOf(ApiError);
  });

  it("rejects an account response after the active identity has changed", () => {
    expect(() => readAccount({ ok: true, data: { id: "first-user", status: "active" } }, "second-user"))
      .toThrow("Your account could not be loaded.");
  });
});
