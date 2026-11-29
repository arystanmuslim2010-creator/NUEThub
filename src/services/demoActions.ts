import { go } from "../app/navigation";
import { store, ui, save, toast } from "../app/store";
import { initial } from "./localRepository";

export function downloadJSON(obj, name) {
  let a = document.createElement("a"),
    u = URL.createObjectURL(
      new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }),
    );
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

export function exportProgress() {
  downloadJSON(
    {
      profile: store.db.profile,
      attempts: store.db.attempts,
      bookmarks: store.db.bookmarks,
      completedStages: store.db.done,
      vocabulary: store.db.words,
      mocks: store.db.mocks,
    },
    "nuet-demo-progress.json",
  );
}

export function resetDemo() {
  if (confirm("Reset all local demo changes and progress?")) {
    store.db = structuredClone(initial);
    save();
    ui.pathSubject = 0;
    go("dashboard");
    toast("Demo reset.");
  }
}
