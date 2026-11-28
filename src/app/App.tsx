import { useEffect, useRef } from "react";
import { useWorkspace, closeModal, render } from "./store";
import { go, toggleWorkspace, adminGo } from "./navigation";
import { Dashboard } from "../pages/Dashboard";
import { PracticePath } from "../features/path";
import { QuestionBank } from "../features/bank";
import { MockTests, ExamPage, checkExpiry } from "../features/mocks";
import { PracticeSessionPage } from "../features/practice";
import { Analytics } from "../pages/Analytics";
import { Vocabulary, VocabularySessionPage } from "../features/vocabulary";
import { ProfilePage } from "../features/profile";
import { AdminPage } from "../features/admin";
import { icon } from "../components/ui";
import type { Page, AdminTab } from "../domain/types";
const students: [Page, string][] = [
  ["dashboard", "Dashboard"],
  ["path", "Practice Path"],
  ["bank", "Question Bank"],
  ["mocks", "Mock Tests"],
  ["analytics", "Analytics"],
  ["vocab", "Vocabulary"],
  ["profile", "Profile"],
];
const admins: [AdminTab, string][] = [
  ["overview", "Overview"],
  ["bank", "Question Bank"],
  ["path", "Practice Path"],
  ["mocks", "Mock Tests"],
  ["vocab", "Vocabulary"],
  ["students", "Students"],
  ["archive", "Archive"],
  ["settings", "Settings"],
];
const pages = {
  dashboard: Dashboard,
  path: PracticePath,
  bank: QuestionBank,
  mocks: MockTests,
  analytics: Analytics,
  vocab: Vocabulary,
  profile: ProfilePage,
  practice: PracticeSessionPage,
  exam: ExamPage,
  vsession: VocabularySessionPage,
  admin: AdminPage,
};
export function App() {
  const { store, ui } = useWorkspace(),
    nav = useRef<HTMLElement>(null);
  const db = store.db;
  const active = ui.admin
    ? ui.adminTab
    : ui.view === "practice"
      ? ui.practice?.origin
      : ui.view === "exam"
        ? "mocks"
        : ui.view === "vsession"
          ? "vocab"
          : ui.view;
  const Screen = pages[ui.view] ?? Dashboard;
  useEffect(() => {
    document.documentElement.classList.toggle("dark", db.profile.dark);
  }, [db.profile.dark]);
  useEffect(() => {
    nav.current
      ?.querySelector(".active")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, ui.admin]);
  useEffect(() => {
    const tick = () => {
      if (store.db.exam?.status === "active") {
        checkExpiry();
        if (ui.view === "exam") render();
      }
      if (
        ui.vsession &&
        Date.now() >= ui.vsession.deadline &&
        !ui.vsession.finished
      ) {
        ui.vsession.finished = true;
        if (ui.view === "vsession") render();
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && ui.modal) closeModal();
    }
    document.addEventListener("keydown", escape);
    return () => {
      clearInterval(timer);
      document.removeEventListener("keydown", escape);
    };
  }, [db, ui]);
  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <button className="brand" onClick={() => go("dashboard")}>
            <span className="mark">N.</span>
            <span style={{ letterSpacing: "-.075em" }}>
              NUET
              <span
                style={{
                  fontWeight: 400,
                  color: "#bacaad",
                  letterSpacing: "-.045em",
                }}
              >
                hub
              </span>
            </span>
          </button>
          <nav className="nav" ref={nav} aria-label="Workspace">
            {(ui.admin ? admins : students).map(([id, label]) => (
              <button
                key={id}
                className={active === id ? "active" : ""}
                onClick={() =>
                  ui.admin ? adminGo(id as AdminTab) : go(id as Page)
                }
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="top-tools">
            <span className="demo">PROTOTYPE 01</span>
            <button
              className="btn smallbtn"
              id="workspace"
              onClick={toggleWorkspace}
            >
              {ui.admin ? "Student ↗" : "Admin ↗"}
            </button>
            <button
              className="account"
              onClick={() => go("profile")}
              aria-label="Profile"
            >
              DS
            </button>
          </div>
        </div>
      </header>
      <main id="app" className="page-main">
        <Screen key={ui.view === "admin" ? ui.adminTab : ui.view} />
      </main>
      <footer className="footer">
        <div className="wrap row between">
          <span>NUEThub · Independent preparation workspace</span>
          <span>
            Interactive prototype · Original demo content · No affiliation with
            NU
          </span>
        </div>
      </footer>
      <div id="modal">
        {ui.modal && (
          <div
            key={ui.modalKey}
            className="modalback"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
          >
            <div className="modal" role="dialog" aria-modal="true">
              <div
                className="row between"
                style={{ justifyContent: "end", marginBottom: "7px" }}
              >
                <button
                  className="btn outline smallbtn"
                  onClick={closeModal}
                  aria-label="Close dialog"
                >
                  {icon("x", 16)}
                </button>
              </div>
              {ui.modal}
            </div>
          </div>
        )}
      </div>
      <div id="toast" aria-live="polite">
        {ui.toastMessage && <div className="toast">{ui.toastMessage}</div>}
      </div>
    </>
  );
}
