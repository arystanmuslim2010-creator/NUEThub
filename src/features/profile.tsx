import { go } from "../app/navigation";
import { safe, btn, header } from "../components/ui";
import { store, ui, save, render, toast } from "../app/store";
import { initial } from "../services/localRepository";

export function ProfilePage() {
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Account settings",
          "Profile",
          "Personalize your preparation and manage your local demo data.",
        )}
        <div className={"main-split"}>
          <div className={"card"}>
            <div className={"row"}>
              <div
                className={"iconbox blue"}
                style={{ width: "54px", height: "54px", fontSize: "22px" }}
              >
                {safe(
                  store.db.profile.name
                    .split(" ")
                    .map((x) => x[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase(),
                )}
              </div>
              <div>
                <h2>{safe(store.db.profile.name)}</h2>
                <p className={"small muted"}>{"Student · local prototype"}</p>
              </div>
            </div>
            <div className={"line"}></div>
            <form
              onSubmit={(event: any) => {
                saveProfile(event, event.currentTarget);
              }}
              className={"stack"}
            >
              <div className={"field"}>
                <label>{"Display name"}</label>
                <input
                  name={"name"}
                  required={true}
                  maxLength={70}
                  defaultValue={safe(store.db.profile.name)}
                />
              </div>
              <div className={"grid2"}>
                <div className={"field"}>
                  <label>{"Exam date"}</label>
                  <input
                    name={"date"}
                    type={"date"}
                    defaultValue={safe(store.db.profile.date)}
                  />
                </div>
                <div className={"field"}>
                  <label>{"Target official score (goal only)"}</label>
                  <input
                    type={"number"}
                    name={"target"}
                    min={"0"}
                    max={"240"}
                    defaultValue={store.db.profile.target}
                  />
                </div>
              </div>
              <div className={"field"}>
                <label>{"Daily question goal"}</label>
                <input
                  name={"goal"}
                  type={"number"}
                  min={"1"}
                  max={"200"}
                  defaultValue={store.db.profile.goal}
                  required={true}
                />
              </div>
              <div>
                {btn(
                  "Save changes",
                  (event: any) => {
                    void 0;
                  },
                  "primary",
                  { type: "submit" },
                )}
              </div>
            </form>
          </div>
          <div className={"stack"}>
            <div className={"card"}>
              <div className={"row between"}>
                <div>
                  <h3>{"Dark mode"}</h3>
                  <p className={"small muted"}>
                    {"Adjust your workspace appearance."}
                  </p>
                </div>
                <button
                  className={"switch"}
                  role={"switch"}
                  aria-checked={store.db.profile.dark}
                  aria-label={"Dark mode"}
                  onClick={(event: any) => {
                    toggleDark();
                  }}
                >
                  <span className={"switchTrack"}></span>
                </button>
              </div>
            </div>
            <div className={"card"}>
              <h3>{"Data and progress"}</h3>
              <p className={"small muted"} style={{ margin: "9px 0 16px" }}>
                {
                  "Export a local JSON copy of learning progress. No account or server is connected."
                }
              </p>
              <div className={"row wraprow"}>
                {btn(
                  "Export progress",
                  (event: any) => {
                    exportProgress();
                  },
                  "outline",
                  {},
                )}
                {btn(
                  "Reset demo",
                  (event: any) => {
                    resetDemo();
                  },
                  "danger",
                  {},
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function saveProfile(e, form) {
  e.preventDefault();
  let f = new FormData(form);
  store.db.profile.name = String(f.get("name")).trim() || "Demo Student";
  store.db.profile.date = String(f.get("date"));
  store.db.profile.goal = Number(f.get("goal"));
  store.db.profile.target = Number(f.get("target"));
  save();
  render();
  toast("Profile saved.");
}

export function toggleDark() {
  store.db.profile.dark = !store.db.profile.dark;
  save();
  render();
}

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
