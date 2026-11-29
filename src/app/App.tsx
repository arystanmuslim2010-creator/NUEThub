import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { header } from "../components/ui";
import type { Page, AdminTab } from "../domain/types";
import type { WorkspaceAccount } from "../services/supabase/account";
import { ProfilePage } from "../features/profile";
import { AdminSecurity } from "../features/AdminSecurity";
import type { PracticeEntry } from "../features/PathWorkspace";

const BankWorkspace = lazy(async () => ({ default: (await import("../features/BankWorkspace")).BankWorkspace }));
const StaffBankWorkspace = lazy(async () => ({ default: (await import("../features/StaffBankWorkspace")).StaffBankWorkspace }));
const PathWorkspace = lazy(async () => ({ default: (await import("../features/PathWorkspace")).PathWorkspace }));
const StaffPathWorkspace = lazy(async () => ({ default: (await import("../features/StaffPathWorkspace")).StaffPathWorkspace }));
const MockWorkspace = lazy(async () => ({ default: (await import("../features/MockWorkspace")).MockWorkspace }));
const StaffMockWorkspace = lazy(async () => ({ default: (await import("../features/StaffMockWorkspace")).StaffMockWorkspace }));
const Dashboard = lazy(async () => ({ default: (await import("../pages/Dashboard")).Dashboard }));
const Analytics = lazy(async () => ({ default: (await import("../pages/Analytics")).Analytics }));
const Vocabulary = lazy(async () => ({ default: (await import("../features/vocabulary")).Vocabulary }));
const StaffVocabulary = lazy(async () => ({ default: (await import("../features/StaffVocabulary")).StaffVocabulary }));
const StaffStudents = lazy(async () => ({ default: (await import("../features/StaffStudents")).StaffStudents }));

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

export function WorkspaceBrand({ onClick }: { onClick: () => void }) {
  return (
    <button className="brand" onClick={onClick}>
      <span className="mark">N.</span>
      <span style={{ letterSpacing: "-.075em" }}>
        NUET<span style={{ fontWeight: 400, color: "#bacaad", letterSpacing: "-.045em" }}>hub</span>
      </span>
    </button>
  );
}

export function App({ account, initialPage, onSignOut, onAccount, onReload, error }: {
  account: WorkspaceAccount;
  initialPage?: Page;
  onSignOut: () => void;
  onAccount: (account: WorkspaceAccount) => void;
  onReload: () => void;
  error: string;
}) {
  const staff = account.roles.some((role) => role !== "student");
  const publisher = account.roles.includes("admin") || account.roles.includes("owner");
  const [page, setPage] = useState<Page>(students.some(([id]) => id === initialPage) ? initialPage : "dashboard");
  const [adminTab, setAdminTab] = useState<AdminTab>("overview");
  const [practiceEntry, setPracticeEntry] = useState<PracticeEntry>(null);
  const [destination, setDestination] = useState<{ id?: string; subject?: string; quick?: boolean }>({});
  const nav = useRef<HTMLElement>(null);
  const admin = staff && page === "admin";
  const active = admin ? adminTab : page === "admin" ? "dashboard" : page;
  const routes = admin ? admins : students;
  const label = routes.find(([id]) => id === active)?.[1] ?? "Dashboard";
  const name = account.profile.display_name.trim();
  const initials = name.split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 2).toUpperCase();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", account.profile.dark_theme);
    return () => document.documentElement.classList.remove("dark");
  }, [account.profile.dark_theme]);

  useEffect(() => {
    nav.current?.querySelector(".active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, admin]);

  function selectPage(next: Page) {
    setPracticeEntry(null);
    setDestination({});
    setPage(next);
    window.scrollTo(0, 0);
  }

  function navigate(next: { page: Page; id?: string; subject?: string; quick?: boolean }) {
    selectPage(next.page);
    setDestination(next);
    if (next.id && (next.page === "path" || next.page === "bank")) setPracticeEntry({ sessionId: next.id });
  }

  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <WorkspaceBrand onClick={() => selectPage("dashboard")} />
          <nav className="nav" ref={nav} aria-label="Workspace">
            {routes.map(([id, text]) => (
              <button key={id} className={active === id ? "active" : ""} onClick={() => {
                if (admin) {
                  setAdminTab(id as AdminTab);
                  window.scrollTo(0, 0);
                } else selectPage(id as Page);
              }}>{text}</button>
            ))}
          </nav>
          <div className="top-tools">
            {staff && <button className="btn smallbtn" id="workspace"
              onClick={() => selectPage(admin ? "dashboard" : "admin")}>
              {admin ? "Student ↗" : "Admin ↗"}
            </button>}
            <button className="account" onClick={() => selectPage("profile")} aria-label="Profile">
              {initials || "N."}
            </button>
          </div>
        </div>
      </header>
      <main id="app" className="page-main">
        {active === "profile" && !admin ? (
          <ProfilePage account={account} onAccount={onAccount} onReload={onReload} onSignOut={onSignOut} />
        ) : active === "bank" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Question Bank…</p>}>
            <BankWorkspace entry={practiceEntry} />
          </Suspense>
        ) : active === "path" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Practice Path…</p>}>
            {practiceEntry ? <BankWorkspace entry={practiceEntry} onReturn={() => setPracticeEntry(null)} /> :
              <PathWorkspace onPractice={setPracticeEntry} initialSubject={destination.subject} />}
          </Suspense>
        ) : active === "mocks" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Mock Tests…</p>}>
            <MockWorkspace attemptId={destination.id} />
          </Suspense>
        ) : active === "dashboard" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Dashboard…</p>}><Dashboard name={name} navigate={navigate} /></Suspense>
        ) : active === "analytics" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Analytics…</p>}>
            <Analytics onMock={(id) => navigate({ page: "mocks", id })} />
          </Suspense>
        ) : active === "vocab" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Vocabulary…</p>}>
            <Vocabulary resumeId={destination.id} quickStart={destination.quick} />
          </Suspense>
        ) : (
          <div className="wrap">
            {header(admin ? "Administration" : "Preparation workspace", label, "")}
            {admin && active === "settings" && publisher
              ? <AdminSecurity />
              : admin && active === "students" && publisher
                ? <Suspense fallback={<p role="status">Loading Students…</p>}><StaffStudents owner={account.roles.includes("owner")} /></Suspense>
              : admin && (active === "bank" || active === "archive")
                ? <Suspense fallback={<p role="status">Loading questions…</p>}>
                    <StaffBankWorkspace key={active} archive={active === "archive"} publisher={publisher} />
                  </Suspense>
                : admin && active === "path" ? (
                  <Suspense fallback={<p role="status">Loading stages…</p>}><StaffPathWorkspace publisher={publisher} /></Suspense>
                ) : admin && active === "mocks" ? (
                  <Suspense fallback={<p role="status">Loading mock papers…</p>}><StaffMockWorkspace publisher={publisher} /></Suspense>
                ) : admin && active === "vocab" ? (
                  <Suspense fallback={<p role="status">Loading words…</p>}><StaffVocabulary publisher={publisher} /></Suspense>
                ) : <section className="card"><p role="status">This section is not available yet.</p></section>}
          </div>
        )}
        {error && <p className="wrap" role="alert">{error}</p>}
      </main>
      <footer className="footer">
        <div className="wrap row between">
          <span>NUEThub · Independent preparation workspace</span>
          <span>No affiliation with NU</span>
        </div>
      </footer>
    </>
  );
}
