// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { Landing } from "../src/landing/Landing";
import {
  PathPreview,
  PracticePreview,
  ExamPreview,
} from "../src/landing/PreviewScreens";
import { storyFrame } from "../src/landing/useStoryMotion";
import type { Page } from "../src/domain/types";
import { Root as AppRoot } from "../src/app/Root";
import { store } from "../src/app/store";

let host: HTMLDivElement, root: Root, open: (page?: Page) => void;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  open = vi.fn();
  window.scrollTo = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  if (!HTMLDialogElement.prototype.showModal)
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
  if (!HTMLDialogElement.prototype.close)
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("nh-marketing", "dark");
  window.history.replaceState(null, "", "/");
});
function mount(el: React.ReactNode) {
  act(() => root.render(el));
}
function click(el: Element | undefined | null) {
  if (!el) throw new Error("Missing interactive element");
  act(() => (el as HTMLElement).click());
}
function button(text: string, within: ParentNode = host) {
  return [...within.querySelectorAll("button")].find(
    (e) => e.textContent?.trim() === text,
  );
}
const jump = () => {};
it("shows the redesign headline and connects sign-in to the actual app", () => {
  mount(<Landing onOpenWorkspace={open} />);
  expect(host.querySelector("h1")?.textContent).toBe(
    "Your next move matters.",
  );
  expect(host.querySelectorAll(".screen")).toHaveLength(5);
  expect(document.documentElement.classList.contains("nh-marketing")).toBe(
    true,
  );
  click(button("Sign in"));
  expect(open).toHaveBeenCalledWith(undefined);
});
it("scrubs scene states in both directions, darkens exam mode, and adapts path", () => {
  const frames = [0, 0.3625, 0.575, 0.7875, 1].map(storyFrame);
  expect(frames.map((f) => f.index)).toEqual([0, 1, 2, 3, 4]);
  expect(frames[3].dark).toBe(1);
  expect(frames[4].dark).toBe(0);
  expect(storyFrame(0.4).adaptive).toBe(true);
  expect(storyFrame(0.3625).adaptive).toBe(false);
  expect(storyFrame(0.1).index).toBe(0);
  expect(storyFrame(-1).p).toBe(0);
  expect(storyFrame(2).p).toBe(1);
});
it("opens the preview menu and jumps without mutating learner data", () => {
  const before = structuredClone(store.db);
  mount(<Landing onOpenWorkspace={open} />);
  click(button("Try the preview"));
  expect(host.querySelector("dialog")?.open).toBe(true);
  click(button("Question bank", host.querySelector("dialog")!));
  expect(host.querySelector("dialog")?.open).toBe(false);
  expect(window.scrollTo).toHaveBeenCalledWith(
    expect.objectContaining({ behavior: "smooth" }),
  );
  expect(store.db).toEqual(before);
});
it("switches the path without changing the underlying database", () => {
  const before = structuredClone(store.db);
  const onAdaptive = vi.fn();
  mount(
    <PathPreview
      active
      reduced={false}
      jump={jump}
      adaptive={false}
      onAdaptive={onAdaptive}
    />,
  );
  click(host.querySelector("#adaptive"));
  expect(onAdaptive).toHaveBeenCalledWith(true);
  mount(
    <PathPreview
      active
      reduced={false}
      jump={jump}
      adaptive
      onAdaptive={onAdaptive}
    />,
  );
  expect(host.querySelector("#nextTopic")?.textContent).toBe("Percentages");
  expect(store.db).toEqual(before);
});
it("gives feedback for both correct and incorrect practice choices", () => {
  mount(<PracticePreview active reduced={false} jump={jump} />);
  click(host.querySelector('[data-answer="4"]'));
  expect(host.querySelector("#answerExplanation")?.textContent).toContain(
    "Not quite",
  );
  click(host.querySelector('[data-answer="5"]'));
  expect(host.querySelector("#answerExplanation")?.textContent).toContain(
    "Correct",
  );
});
it("flags exam questions and does not reveal correctness", () => {
  mount(<ExamPreview active reduced={false} jump={jump} />);
  click(host.querySelector("#flag"));
  expect(host.querySelector("#flag")?.getAttribute("aria-pressed")).toBe(
    "true",
  );
  click(host.querySelector("#mockOptions .option"));
  expect(host.querySelector("#mockOptions .selected")).not.toBeNull();
  expect(host.textContent).toContain("Answers and explanations are hidden");
});
it("flips vocabulary cards, repeats or advances, and sets duration", () => {
  mount(<Landing onOpenWorkspace={open} />);
  click(button("10 min"));
  expect(host.textContent).toContain("10-minute session");
  click(host.querySelector(".flash"));
  expect(host.querySelector(".flash")?.classList.contains("flipped")).toBe(
    true,
  );
  click(button("Review again"));
  expect(host.querySelector(".flash")?.classList.contains("flipped")).toBe(
    false,
  );
  click(button("Got it"));
  expect(host.querySelector(".flash")?.textContent).toContain("Constraint");
});
it("opens the branded access screen from the landing and hides navigation before sign-in", () => {
  window.history.replaceState(null, "", "/");
  mount(<AppRoot />);
  click(button("Sign in"));
  expect(window.location.hash).toBe("#workspace");
  expect(host.querySelector(".nh-landing")).toBeNull();
  expect(document.documentElement.classList.contains("nh-marketing")).toBe(
    false,
  );
  const brand = host.querySelector(".top .brand");
  expect(brand?.querySelector("img")?.alt ?? brand?.textContent).toContain("NUEThub");
  expect(host.textContent).toContain("Sign in");
  expect(host.querySelectorAll(".nav button")).toHaveLength(0);
});
