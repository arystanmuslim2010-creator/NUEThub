// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminHref, adminSections, navigateWorkspace, readWorkspaceRoute, rememberAuthDestination,
  studentHref, studentSections, takeAuthDestination, workspaceHome } from "../src/app/workspaceRoutes";

const read = (href: string) => readWorkspaceRoute(new URL(href, window.location.origin));
const session = "00000000-0000-4000-8000-000000000001";
const subject = "00000000-0000-4000-8000-000000000002";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("workspace URLs", () => {
  it.each(studentSections)("resolves the Student %s link", (page, slug) => {
    expect(studentHref({ page })).toBe("/workspace/" + slug);
    expect(read(studentHref({ page }))).toMatchObject({ area: "student", page });
  });

  it.each(adminSections)("resolves the Admin %s link", (tab, slug) => {
    expect(adminHref(tab)).toBe("/workspace/admin/" + slug);
    expect(read(adminHref(tab))).toEqual({ area: "admin", tab });
  });

  it.each(["path", "bank", "mocks", "vocab"] as const)("round-trips a %s session link", (page) => {
    const dest = { page, id: session, subject: page === "path" ? subject : undefined };
    expect(read(studentHref(dest))).toEqual({ area: "student", ...dest });
  });

  it("keeps landing and default workspace distinct and reports invalid deep links", () => {
    expect(read("/")).toBeNull();
    expect(read("/#workspace")).toEqual({ area: "student", page: "dashboard" });
    expect(read("/workspace")).toEqual({ area: "student", page: "dashboard" });
    expect(read("/workspace/admin/")).toEqual({ area: "admin", tab: "overview" });
    expect(read("/workspace/does-not-exist")).toEqual({ area: "unknown" });
    expect(read("/workspace/vocabulary?session=bad")).toEqual({ area: "unknown" });
    expect(read("/workspace/dashboard?session=" + session)).toEqual({ area: "unknown" });
    expect(read("/workspace/question-bank?subject=" + subject)).toEqual({ area: "unknown" });
  });

  it("preserves a bank topic on direct entry and session return", () => {
    const bank = { page: "bank" as const, topic: subject, id: session };
    const href = studentHref(bank);
    expect(read(href)).toMatchObject(bank);
    expect(read(studentHref({ page: "bank", topic: bank.topic }))).toMatchObject({ page: "bank", topic: subject });
    expect(read("/workspace/question-bank?topic=bad")).toEqual({ area: "unknown" });
    expect(read("/workspace/mocks?topic=" + subject)).toEqual({ area: "unknown" });
  });

  it("pushes actual navigations, skips duplicate URLs and replaces the callback entry", () => {
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    navigateWorkspace("/workspace/profile");
    navigateWorkspace("/workspace/profile");
    expect(push).toHaveBeenCalledTimes(1);
    navigateWorkspace("/workspace/analytics", true);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/workspace/analytics");
  });

  it("restores the requested URL after auth once, keeping recovery separate", () => {
    navigateWorkspace(adminHref("students"));
    rememberAuthDestination();
    navigateWorkspace(studentHref({ page: "vocab", id: session }));
    rememberAuthDestination(true);
    expect(takeAuthDestination(false)).toBe(adminHref("students"));
    expect(takeAuthDestination(false)).toBe(workspaceHome);
    expect(takeAuthDestination(true)).toBe(studentHref({ page: "vocab", id: session }));
  });

  it("rejects foreign, unknown and stale return destinations", () => {
    for (const state of [
      { target: "https://other.test/workspace/profile", saved: Date.now() },
      { target: "/workspace/unknown", saved: Date.now() },
      { target: "/workspace/profile", saved: Date.now() - 61 * 60_000 },
    ]) {
      localStorage.setItem("nuethub:auth-destination:sign-in", JSON.stringify(state));
      expect(takeAuthDestination(false)).toBe(workspaceHome);
    }
  });
});
