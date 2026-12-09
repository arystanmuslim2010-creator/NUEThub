import { useSyncExternalStore } from "react";
import type { AdminTab } from "../domain/types";

export const studentSections = [
  ["dashboard", "dashboard", "Dashboard"],
  ["path", "practice-path", "Practice Path"],
  ["bank", "question-bank", "Question Bank"],
  ["mocks", "mock-tests", "Mock Tests"],
  ["analytics", "analytics", "Analytics"],
  ["vocab", "vocabulary", "Vocabulary"],
  ["profile", "profile", "Profile"],
] as const;

export const adminSections = [
  ["overview", "overview", "Overview"],
  ["bank", "question-bank", "Question Bank"],
  ["path", "practice-path", "Practice Path"],
  ["mocks", "mock-tests", "Mock Tests"],
  ["vocab", "vocabulary", "Vocabulary"],
  ["students", "students", "Students"],
  ["archive", "archive", "Archive"],
  ["settings", "settings", "Settings"],
] as const;

type StudentPage = typeof studentSections[number][0];
export type StudentDestination = { page: StudentPage; id?: string; subject?: string; topic?: string };
export type WorkspaceRoute = ({ area: "student" } & StudentDestination)
  | { area: "admin"; tab: AdminTab; draft?: string; pathId?: string }
  | { area: "unknown" };
const notification = "nuethub:navigation";
const identifier = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const callbackPath = "/workspace/auth/callback";
export const confirmationPath = "/workspace/auth/confirm";
export const workspaceHome = "/#workspace";

export function readWorkspaceRoute(address: URL): WorkspaceRoute | null {
  const path = address.pathname.replace(/\/$/, "") || "/";
  if (path === "/workspace" || (path === "/" && address.hash === "#workspace") || path === callbackPath || path === confirmationPath) {
    return { area: "student", page: "dashboard" };
  }
  if (!path.startsWith("/workspace/")) return null;
  if (path === "/workspace/admin") return { area: "admin", tab: "overview" };
  const admin = adminSections.find(([, slug]) => path === "/workspace/admin/" + slug);
  if (admin) {
    const tab = admin[0];
    const draft = address.searchParams.get("draft");
    const pathId = address.searchParams.get("path");
    if (draft === null && pathId === null) return { area: "admin", tab };
    if (!identifier.test(draft ?? "") || !["bank", "path", "mocks", "vocab"].includes(tab) ||
      (tab === "path" ? !identifier.test(pathId ?? "") : pathId !== null)) return { area: "unknown" };
    return { area: "admin", tab, draft: draft.toLowerCase(), pathId: pathId?.toLowerCase() };
  }
  const student = studentSections.find(([, slug]) => path === "/workspace/" + slug);
  if (!student) return { area: "unknown" };
  const page = student[0];
  const id = address.searchParams.get("session");
  const subject = address.searchParams.get("subject");
  const topic = address.searchParams.get("topic");
  if (id !== null && (!identifier.test(id) || !["bank", "path", "mocks", "vocab"].includes(page))) {
    return { area: "unknown" };
  }
  if (subject !== null && (!identifier.test(subject) || page !== "path")) return { area: "unknown" };
  if (topic !== null && (!identifier.test(topic) || page !== "bank")) return { area: "unknown" };
  return { area: "student", page, id: id?.toLowerCase(), subject: subject?.toLowerCase(),
    ...(topic !== null ? { topic: topic.toLowerCase() } : {}) };
}

export function studentHref({ page, id, subject, topic }: StudentDestination) {
  const slug = studentSections.find(([section]) => section === page)[1];
  const query = new URLSearchParams();
  if (id) query.set("session", id);
  if (subject) query.set("subject", subject);
  if (topic) query.set("topic", topic);
  return "/workspace/" + slug + (query.size ? "?" + query : "");
}

export function adminHref(tab: AdminTab, draft?: string, pathId?: string) {
  const slug = "/workspace/admin/" + adminSections.find(([section]) => section === tab)[1];
  if (!draft) return slug;
  const query = new URLSearchParams({ draft });
  if (pathId) query.set("path", pathId);
  return slug + "?" + query;
}

export function navigateWorkspace(target: string, replace = false) {
  if (currentAddress() === target) return;
  if (replace) window.history.replaceState(null, "", target);
  else window.history.pushState(null, "", target);
  window.dispatchEvent(new Event(notification));
}

export const currentAddress = () => window.location.pathname + window.location.search + window.location.hash;

export function useWorkspaceAddress() {
  return useSyncExternalStore(subscribe, currentAddress);
}

function subscribe(onChange: () => void) {
  const events = ["popstate", "hashchange", notification];
  for (const event of events) window.addEventListener(event, onChange);
  return () => { for (const event of events) window.removeEventListener(event, onChange); };
}

const authDestinationKey = (recovering: boolean) => "nuethub:auth-destination:" + (recovering ? "recovery" : "sign-in");

export function rememberAuthDestination(recovering = false) {
  const route = readWorkspaceRoute(new URL(window.location.href));
  if (!route || route.area === "unknown" || [callbackPath, confirmationPath].includes(window.location.pathname)) return;
  const target = route.area === "admin" ? adminHref(route.tab, route.draft, route.pathId) : studentHref(route);
  try { localStorage.setItem(authDestinationKey(recovering), JSON.stringify({ target, saved: Date.now() })); }
  catch { /* Sign-in can still proceed when browser storage is unavailable. */ }
}

export function takeAuthDestination(recovering: boolean) {
  const key = authDestinationKey(recovering);
  try {
    const stored = localStorage.getItem(key);
    localStorage.removeItem(key);
    if (!stored) return workspaceHome;
    const { target, saved } = JSON.parse(stored);
    if (typeof target !== "string" || !target.startsWith("/workspace/") || [callbackPath, confirmationPath].includes(target) ||
      !Number.isFinite(saved) || saved > Date.now() || Date.now() - saved > 60 * 60_000) return workspaceHome;
    const route = readWorkspaceRoute(new URL(target, window.location.origin));
    if (route && route.area !== "unknown") return route.area === "admin" ? adminHref(route.tab) : studentHref(route);
  } catch { /* A missing browser storage entry falls back to the workspace home. */ }
  return workspaceHome;
}
