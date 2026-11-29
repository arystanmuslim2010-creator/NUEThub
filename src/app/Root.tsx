import { useEffect } from "react";
import { Landing } from "../landing/Landing";
import { WorkspaceEntry } from "./WorkspaceEntry";
import type { Page } from "../domain/types";
import { navigateWorkspace, readWorkspaceRoute, studentHref, studentSections, useWorkspaceAddress, workspaceHome } from "./workspaceRoutes";

/** Marketing and application are separate React surfaces; the workspace is not redesigned. */
export function Root() {
  const address = useWorkspaceAddress();
  const route = readWorkspaceRoute(new URL(address, window.location.origin));
  const workspace = Boolean(route);
  useEffect(() => {
    document.title = workspace
      ? "NUEThub · Preparation workspace"
      : "NUEThub — Prepare for NUET";
    if (!workspace) document.documentElement.classList.remove("dark");
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [workspace]);
  function openWorkspace(page?: Page) {
    const section = studentSections.find(([id]) => id === page);
    navigateWorkspace(section && page !== "dashboard" ? studentHref({ page: section[0] }) : workspaceHome);
  }
  return route
    ? <WorkspaceEntry route={route} address={address} />
    : <Landing onOpenWorkspace={openWorkspace} />;
}
