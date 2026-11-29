// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BillingControls } from "../src/features/BillingControls";
import { actOnBilling, myBilling, type BillingView } from "../src/services/supabase/dodoBilling";

vi.mock("../src/services/supabase/dodoBilling", () => ({
  actOnBilling: vi.fn(),
  myBilling: vi.fn(),
  testHostedUrl: vi.fn(),
}));

const checkout: BillingView = {
  enabled: true,
  checkout: { state: "pending", id: "fixture" },
  subscription: null,
  payments: [],
};
const paid: BillingView = {
  ...checkout,
  checkout: { ...checkout.checkout!, state: "active" },
  subscription: { status: "active", paidThrough: "2026-12-29T13:22:39Z", nextBilling: "2026-12-29T13:22:39Z",
    cancelScheduled: false, accessState: "active" },
  payments: [{ external_ref: "payment_fixture", state: "captured", currency: "KZT", amount_minor: 500000,
    refund_amount_minor: 0, paid_at: "2026-11-29T13:22:39Z" }],
};

describe("Dodo checkout return", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    vi.resetAllMocks();
    vi.mocked(actOnBilling).mockResolvedValue({ currency: "KZT", amountMinor: 500000, checkoutReady: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState({}, "", "/");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits for the server after a checkout URL claims payment succeeded", async () => {
    window.history.replaceState({}, "", "/workspace/profile?billing=return&status=succeeded");
    vi.mocked(myBilling).mockResolvedValueOnce(checkout).mockResolvedValueOnce(checkout).mockResolvedValue(paid);
    const refresh = vi.fn();

    await act(async () => root.render(<BillingControls refresh={refresh} />));
    expect(container.textContent).toContain("Checking payment");
    expect(container.textContent).not.toContain("TEST payment verified");
    expect(actOnBilling).toHaveBeenCalledWith({ action: "refresh" });

    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(container.textContent).not.toContain("TEST payment verified");
    expect(refresh).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(container.textContent).toContain("TEST payment verified");
    expect(container.textContent).toContain("Payment history");
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(myBilling).toHaveBeenCalledTimes(3);
  });

  it("keeps one status request in flight when the server is slow", async () => {
    let complete: (view: BillingView) => void = () => {};
    const slowRequest = new Promise<BillingView>(resolve => { complete = resolve; });
    vi.mocked(myBilling).mockResolvedValueOnce(checkout).mockReturnValueOnce(slowRequest).mockResolvedValue(checkout);

    await act(async () => root.render(<BillingControls refresh={vi.fn()} />));
    await act(() => vi.advanceTimersByTimeAsync(18000));
    expect(myBilling).toHaveBeenCalledTimes(2);

    await act(async () => complete(checkout));
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(myBilling).toHaveBeenCalledTimes(3);
  });
});
