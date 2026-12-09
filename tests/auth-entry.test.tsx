// @vitest-environment jsdom
import { AuthApiError } from "@supabase/supabase-js";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AuthEntry } from "../src/app/AuthEntry";

const { requestRecovery, requestConfirmation } = vi.hoisted(() => ({ requestRecovery: vi.fn(), requestConfirmation: vi.fn() }));
vi.mock("../src/services/supabase/client", () => ({
  authRedirect: () => "http://127.0.0.1:55173/workspace/auth/callback",
  supabase: { auth: { resetPasswordForEmail: requestRecovery, resend: requestConfirmation } },
}));

it("explains an email rate limit without retrying or claiming a recovery link was sent", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requestRecovery.mockResolvedValue({
    error: new AuthApiError("email rate limit exceeded", 429, "over_email_send_rate_limit"),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AuthEntry recovery={false} onRecovered={() => {}} callbackError="" />));
    const reset = [...host.querySelectorAll("button")].find((button) => button.textContent === "Forgot password?")!;
    await act(async () => reset.click());
    host.querySelector<HTMLInputElement>("input[name=email]")!.value = "learner@example.invalid";
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());

    expect(requestRecovery).toHaveBeenCalledExactlyOnceWith("learner@example.invalid", {
      redirectTo: "http://127.0.0.1:55173/workspace/auth/callback?flow=recovery",
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "The email sending limit was reached. Wait before requesting another email.",
    );
    expect(host.querySelector('[role="status"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("requests a fresh signup confirmation with the normal callback", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requestConfirmation.mockResolvedValue({ error: null });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AuthEntry recovery={false} onRecovered={() => {}} callbackError="" initialMode="resend" />));
    expect(host.querySelector("input[type=password]")).toBeNull();
    host.querySelector<HTMLInputElement>("input[name=email]")!.value = "learner@example.invalid";
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(requestConfirmation).toHaveBeenCalledExactlyOnceWith({
      type: "signup", email: "learner@example.invalid",
      options: { emailRedirectTo: "http://127.0.0.1:55173/workspace/auth/callback" },
    });
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/If this address still needs confirmation/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
