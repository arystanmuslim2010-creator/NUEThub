import { status } from "../domain/selectors";
import { store, ui, render } from "./store";

export function go(v) {
  if (
    ["active", "between"].includes(store.db.exam?.status) &&
    v !== "exam" &&
    ui.view === "exam" &&
    !confirm(
      "Your timed exam will continue in the background. Leave this screen?",
    )
  )
    return;
  ui.view = v;
  ui.practice = null;
  ui.vsession = null;
  if (v === "admin") ui.admin = true;
  else if (v !== "profile") ui.admin = false;
  render();
  window.scrollTo(0, 0);
}

export function toggleWorkspace() {
  if (ui.admin) go("dashboard");
  else go("admin");
}

export function adminGo(v) {
  ui.adminTab = v;
  ui.view = "admin";
  render();
  window.scrollTo(0, 0);
}
