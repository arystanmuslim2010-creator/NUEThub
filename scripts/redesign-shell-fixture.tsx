import { createRoot } from "react-dom/client";
import { App } from "../src/app/App";
import { readWorkspaceRoute, useWorkspaceAddress } from "../src/app/workspaceRoutes";
import type { WorkspaceAccount } from "../src/services/supabase/account";
import "../src/styles/index.css";
import "../src/styles/redesign.css";

// Vite serves this file only for local shell QA. It uses no service credentials.
const options = new URLSearchParams(location.search);
const staff = options.get("role") === "admin";
const account: WorkspaceAccount = {
  id: "00000000-0000-4000-8000-000000000001", roles: staff ? ["student", "admin"] : ["student"],
  profile: { display_name: "Review account", exam_date: null, daily_goal: 20, timezone: "Asia/Almaty",
    raw_goal_correct: null, raw_goal_total: null, dark_theme: options.has("dark"), revision: 1 },
  access: { plan: "free", planVersionId: "local-fixture", paidThrough: null, cancellationScheduled: false, features: [] },
};
history.replaceState(null, "", staff ? "/workspace/admin/overview" : "/#workspace");

function Fixture() {
  const address = useWorkspaceAddress();
  const route = readWorkspaceRoute(new URL(address, location.origin));
  if (!route) return null;
  return <App route={route} address={address} account={account} onSignOut={() => {}} onAccount={() => {}}
    onReload={() => {}} error="" />;
}

createRoot(document.getElementById("root")).render(<Fixture />);
