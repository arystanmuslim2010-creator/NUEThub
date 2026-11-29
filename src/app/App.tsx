import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { header } from "../components/ui";
import type { WorkspaceAccount } from "../services/supabase/account";
import { ProfilePage } from "../features/profile";
import { AdminSecurity } from "../features/AdminSecurity";
import type { PracticeEntry } from "../features/PathWorkspace";
import { adminHref, adminSections, currentAddress, navigateWorkspace, studentHref, studentSections,
  type StudentDestination, type WorkspaceRoute } from "./workspaceRoutes";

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

export function App({ account, route, address, onSignOut, onAccount, onReload, error }: {
  account: WorkspaceAccount;
  route: WorkspaceRoute;
  address: string;
  onSignOut: () => void;
  onAccount: (account: WorkspaceAccount) => void;
  onReload: () => void;
  error: string;
}) {
  const staff = account.roles.some((role) => role !== "student");
  const publisher = account.roles.includes("admin") || account.roles.includes("owner");
  const [launch, setLaunch] = useState<{ address: string; practice?: PracticeEntry; quick?: boolean }>(null);
  const nav = useRef<HTMLElement>(null);
  const location = useMemo(() => ({ address }), [address]);
  const activeLocation = useRef(location);
  const admin = route.area === "admin" && staff;
  const denied = route.area === "admin" && (!staff || (!publisher && ["students", "settings"].includes(route.tab)));
  const active = route.area === "admin" ? route.tab : route.area === "student" ? route.page : undefined;
  const routes = admin ? adminSections : studentSections;
  const label = routes.find(([id]) => id === active)?.[2] ?? "Workspace";
  const destination = route.area === "student" ? route : null;
  const practiceEntry = useMemo<PracticeEntry>(() => destination?.id ? { sessionId: destination.id }
    : launch?.address === address ? launch.practice ?? null : null, [destination?.id, launch, address]);
  const name = account.profile.display_name.trim();
  const initials = name.split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 2).toUpperCase();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", account.profile.dark_theme);
    return () => document.documentElement.classList.remove("dark");
  }, [account.profile.dark_theme]);

  useEffect(() => {
    activeLocation.current = location;
    nav.current?.querySelector(".active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    window.scrollTo(0, 0);
    setLaunch((current) => current?.address === address ? current : null);
    return () => { activeLocation.current = null; };
  }, [location, address]);

  function navigate(next: StudentDestination & { quick?: boolean }) {
    const target = studentHref(next);
    setLaunch(next.quick ? { address: target, quick: true } : null);
    navigateWorkspace(target);
  }

  function sessionOpened(id: string) {
    if (activeLocation.current === location && currentAddress() === address && destination && destination.id !== id) {
      navigate({ ...destination, id });
    }
  }

  function leaveSession() {
    if (destination) navigate({ page: destination.page, subject: destination.subject });
  }

  function practiceRequested(entry: PracticeEntry) {
    if ("sessionId" in entry) sessionOpened(entry.sessionId);
    else setLaunch({ address, practice: entry });
  }

  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <WorkspaceBrand onClick={() => navigate({ page: "dashboard" })} />
          <nav className="nav" ref={nav} aria-label="Workspace">
            {admin ? adminSections.map(([id, , text]) => (
              <button key={id} className={active === id ? "active" : ""} aria-current={active === id ? "page" : undefined}
                onClick={() => navigateWorkspace(adminHref(id))}>{text}</button>
            )) : studentSections.map(([id, , text]) => (
              <button key={id} className={destination?.page === id ? "active" : ""} aria-current={destination?.page === id ? "page" : undefined}
                onClick={() => navigate({ page: id })}>{text}</button>
            ))}
          </nav>
          <div className="top-tools">
            {staff && <button className="btn smallbtn" id="workspace"
              onClick={() => admin ? navigate({ page: "dashboard" }) : navigateWorkspace(adminHref("overview"))}>
              {admin ? "Student ↗" : "Admin ↗"}
            </button>}
            <button className="account" onClick={() => navigate({ page: "profile" })} aria-label="Profile">
              {initials || "N."}
            </button>
          </div>
        </div>
      </header>
      <main id="app" className="page-main">
        {denied || route.area === "unknown" ? (
          <div className="wrap">
            {header("Workspace", denied ? "Access denied" : "Page not found", "")}
            <p role="alert">{denied ? "You do not have permission to open this section." : "This workspace link is invalid."}</p>
            <button className="btn outline" onClick={() => navigate({ page: "dashboard" })}>Go to Dashboard</button>
          </div>
        ) : active === "profile" && !admin ? (
          <ProfilePage account={account} onAccount={onAccount} onReload={onReload} onSignOut={onSignOut} />
        ) : active === "bank" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Question Bank…</p>}>
            <BankWorkspace key={address} entry={practiceEntry} onSession={sessionOpened} onReturn={leaveSession} />
          </Suspense>
        ) : active === "path" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Practice Path…</p>}>
            {practiceEntry ? <BankWorkspace key={address} entry={practiceEntry} fromPath onSession={sessionOpened} onReturn={leaveSession} /> :
              <PathWorkspace key={address} onPractice={practiceRequested} initialSubject={destination?.subject}
                onSubject={(subject) => navigate({ page: "path", subject })} />}
          </Suspense>
        ) : active === "mocks" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Mock Tests…</p>}>
            <MockWorkspace key={address} attemptId={destination?.id} onSession={sessionOpened} onReturn={leaveSession} />
          </Suspense>
        ) : active === "dashboard" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Dashboard…</p>}><Dashboard name={name} navigate={navigate} /></Suspense>
        ) : active === "analytics" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Analytics…</p>}>
            <Analytics onMock={(id) => navigate({ page: "mocks", id })} />
          </Suspense>
        ) : active === "vocab" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Vocabulary…</p>}>
            <Vocabulary key={address} resumeId={destination?.id} quickStart={launch?.address === address && launch.quick}
              onSession={sessionOpened} onReturn={leaveSession} />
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
