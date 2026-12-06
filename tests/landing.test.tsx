// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { Landing } from "../src/landing/Landing";
import { Root as AppRoot } from "../src/app/Root";

vi.mock("../src/services/supabase/client", () => ({ supabase: null }));

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  window.scrollTo = vi.fn();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});
function click(text: string) {
  const button = [...host.querySelectorAll("button")].find((item) =>
    (item.getAttribute("aria-label") ?? [...item.childNodes].filter((node) =>
      !(node instanceof Element && node.getAttribute("aria-hidden") === "true")).map((node) => node.textContent).join("").trim()) === text);
  if (!button) throw new Error("Missing interactive element: " + text);
  act(() => button.click());
}

it("uses the reference headline and opens the actual workspace from the hero", () => {
  const open = vi.fn();
  act(() => root.render(<Landing onOpenWorkspace={open} />));
  expect(host.querySelector("h1")?.textContent).toBe("Your next move matters.");
  expect(host.querySelectorAll("canvas.diamond-field")).toHaveLength(1);
  expect(host.querySelector(".story, .app-shell, .scene-dots")).toBeNull();
  click("Start preparing");
  expect(open).toHaveBeenCalledWith();
});

it("offers a normal section anchor and real destinations from the second scene", () => {
  const open = vi.fn();
  act(() => root.render(<Landing onOpenWorkspace={open} />));
  expect(host.querySelector('a[href="#approach"]')).not.toBeNull();
  expect(host.querySelector("#approach figure figcaption")?.textContent).toBe("Practice Path preview");
  click("Question Bank");
  expect(open).toHaveBeenCalledWith("bank");
  click("Vocabulary");
  expect(open).toHaveBeenCalledWith("vocab");
});

it("pauses and resumes hero motion through the accessible control", () => {
  act(() => root.render(<Landing onOpenWorkspace={vi.fn()} />));
  click("Pause motion");
  expect(host.querySelector(".motion-button")?.getAttribute("aria-pressed")).toBe("true");
  click("Resume motion");
  expect(host.querySelector(".motion-button")?.getAttribute("aria-pressed")).toBe("false");
});

it("preserves the branded signed-out route without showing authenticated navigation", () => {
  act(() => root.render(<AppRoot />));
  click("Sign in");
  expect(window.location.hash).toBe("#workspace");
  expect(host.querySelector(".nh-landing")).toBeNull();
  expect(host.querySelector(".quiet-auth-header .brand")).not.toBeNull();
  expect(host.textContent).toContain("Sign in");
  expect(host.querySelector(".workspace-navigation")).toBeNull();
});
