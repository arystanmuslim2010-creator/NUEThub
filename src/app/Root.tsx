import { useEffect, useState } from "react";
import { Landing } from "../landing/Landing";
import { WorkspaceEntry } from "./WorkspaceEntry";
import type { Page } from "../domain/types";

/** Marketing and application are separate React surfaces; the workspace is not redesigned. */
function workspaceLocation() {
  return (
    window.location.hash === "#workspace" ||
    window.location.pathname === "/workspace" ||
    window.location.pathname.startsWith("/workspace/")
  );
}
export function Root() {
  const [workspace, setWorkspace] = useState(workspaceLocation);
  const [requestedPage, setRequestedPage] = useState<Page>();
  useEffect(() => {
    const sync = () => setWorkspace(workspaceLocation());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  useEffect(() => {
    document.title = workspace
      ? "NUEThub · Preparation workspace"
      : "NUEThub — Prepare for NUET";
    if (!workspace) document.documentElement.classList.remove("dark");
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [workspace]);
  function openWorkspace(page?: Page) {
    setRequestedPage(page);
    if (!workspaceLocation()) window.location.hash = "workspace";
    setWorkspace(true);
  }
  return workspace
    ? <WorkspaceEntry initialPage={requestedPage} />
    : <Landing onOpenWorkspace={openWorkspace} />;
}
