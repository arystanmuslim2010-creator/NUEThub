import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { header } from "../components/ui";
import { WorkshopIcon } from "../components/WorkshopIcon";
import { BrandImage } from "../components/BrandImage";
import { readAccount, type WorkspaceAccount } from "../services/supabase/account";
import { supabase } from "../services/supabase/client";
import { transportApiError } from "../services/supabase/apiError";
import { ProfilePage } from "../features/profile";
import type { PracticeEntry } from "../features/PathWorkspace";
import type { VocabularyPracticeState } from "../services/supabase/vocabulary";
import { adminHref, adminSections, currentAddress, navigateWorkspace, studentHref, studentSections,
  type StudentDestination, type WorkspaceRoute } from "./workspaceRoutes";

const BankWorkspace = lazy(async () => ({ default: (await import("../features/BankWorkspace")).BankWorkspace }));
const AdminStudio = lazy(async () => ({ default: (await import("../features/AdminStudio")).AdminStudio }));
const AdminSettings = lazy(async () => ({ default: (await import("../features/AdminSettings")).AdminSettings }));
const AdminArchive = lazy(async () => ({ default: (await import("../features/AdminArchive")).AdminArchive }));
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
const navIcons = { dashboard: "dashboard", overview: "dashboard", path: "practice", bank: "bank", mocks: "mock",
  analytics: "analytics", vocab: "vocabulary", profile: "profile", students: "profile", archive: "archive", settings: "settings" } as const;

export function App({ account, email, route, address, onSignOut, onAccount, onReload, error }: {
  account: WorkspaceAccount;
  email?: string;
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
  const [expanded, setExpanded] = useState(false);
  const [vocabularyFilters, setVocabularyFilters] = useState<VocabularyPracticeState[] | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [appearanceError, setAppearanceError] = useState("");
  const [changingTheme, setChangingTheme] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const lastStudentAddress = useRef(studentHref({ page: "dashboard" }));
  const themeRequest = useRef<{ revision: number; id: string }>(null);
  const themePending = useRef(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const location = useMemo(() => ({ address }), [address]);
  const activeLocation = useRef(location);
  const admin = route.area === "admin" && staff;
  const denied = route.area === "admin" && (!staff || (!publisher && ["students", "settings"].includes(route.tab)));
  const active = route.area === "admin" ? route.tab : route.area === "student" ? route.page : undefined;
  const routes = admin ? adminSections : studentSections;
  const label = routes.find(([id]) => id === active)?.[2] ?? "Workspace";
  const selectedDraft = route.area === "admin" ? route.draft : undefined;
  const selectedPath = route.area === "admin" ? route.pathId : undefined;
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
    if (route.area === "student") lastStudentAddress.current = address;
    if (drawer.current?.open) drawer.current.close();
    window.scrollTo(0, 0);
    setLaunch((current) => current?.address === address ? current : null);
    return () => { activeLocation.current = null; };
  }, [location, address]);

  useEffect(() => {
    const desktop = window.matchMedia?.("(min-width: 721px)");
    if (!desktop) return;
    function onResize() { if (desktop.matches && drawer.current?.open) drawer.current.close(); }
    desktop.addEventListener("change", onResize);
    return () => desktop.removeEventListener("change", onResize);
  }, []);

  function navigate(next: StudentDestination & { quick?: boolean }) {
    const target = studentHref(next);
    setLaunch(next.quick ? { address: target, quick: true } : null);
    navigateWorkspace(target);
  }

  async function changeTheme() {
    if (!supabase || themePending.current) return;
    themePending.current = true;
    setChangingTheme(true);
    setAppearanceError("");
    const revision = account.profile.revision;
    if (themeRequest.current?.revision !== revision) themeRequest.current = { revision, id: crypto.randomUUID() };
    try {
      const response = await supabase.rpc("update_profile", {
        patch: { dark_theme: !account.profile.dark_theme }, expected_revision: revision, request_id: themeRequest.current.id,
      });
      if (response.error) throw transportApiError(response.status);
      onAccount(readAccount(response.data, account.id));
      themeRequest.current = null;
    } catch (cause) {
      setAppearanceError(cause instanceof Error ? cause.message : "Appearance could not be saved.");
    } finally {
      themePending.current = false;
      setChangingTheme(false);
    }
  }

  function sessionOpened(id: string) {
    if (activeLocation.current === location && currentAddress() === address && destination && destination.id !== id) {
      navigate({ ...destination, id });
    }
  }

  function leaveSession() {
    if (destination) navigate({ page: destination.page, subject: destination.subject, topic: destination.topic });
  }

  function practiceRequested(entry: PracticeEntry) {
    if ("sessionId" in entry) sessionOpened(entry.sessionId);
    else setLaunch({ address, practice: entry });
  }

  function navigation(id: string) {
    return <nav id={id} className="workspace-navigation" aria-label={admin ? "Administration" : "Workspace"}>
      {routes.map(([section, , text]) => {
        const destinationHref = admin ? adminHref(section as typeof adminSections[number][0])
          : studentHref({ page: section as StudentDestination["page"] });
        return <a key={section} href={destinationHref}
          className={active === section ? "active" : undefined}
          aria-current={active === section ? "page" : undefined} title={text} aria-label={text}
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (drawer.current?.open) drawer.current.close();
            navigateWorkspace(destinationHref);
          }}><WorkshopIcon name={navIcons[section]} /><span>{text}</span></a>;
      })}
    </nav>;
  }

  return (
    <div className={expanded ? "workspace-shell rail-expanded" : "workspace-shell"}>
      <a className="skip-link" href="#app" onClick={(event) => {
        event.preventDefault();
        document.getElementById("app")?.focus();
      }}>Skip to content</a>
      <aside className="workspace-rail">
        <button className="brand rail-brand" type="button" onClick={() =>
          admin ? navigateWorkspace(adminHref("overview")) : navigate({ page: "dashboard" })}>
          <BrandImage compact={!expanded} />
        </button>
        <button type="button" className="rail-toggle" aria-expanded={expanded} aria-controls="desktop-navigation"
          aria-label={expanded ? "Collapse navigation" : "Expand navigation"}
          onClick={() => setExpanded(!expanded)}><WorkshopIcon name={expanded ? "panel" : "expand"} /></button>
        {navigation("desktop-navigation")}
        <button className="account rail-profile" type="button" onClick={() => navigate({ page: "profile" })} aria-label="Profile">
          {initials || <WorkshopIcon name="profile" />}
        </button>
      </aside>
      <dialog className="workspace-drawer" aria-label="Workspace navigation" id="mobile-navigation"
        ref={drawer} onClose={() => setDrawerOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        <div className="drawer-content">
          <div className="drawer-brand-row">
            <button className="brand" type="button" onClick={() => {
              drawer.current?.close();
              if (admin) navigateWorkspace(adminHref("overview"));
              else navigate({ page: "dashboard" });
            }}><BrandImage /></button>
            <button type="button" className="rail-toggle" aria-label="Close navigation" onClick={() => drawer.current?.close()}>
              <WorkshopIcon name="close" />
            </button>
          </div>
          {navigation("drawer-navigation")}
        </div>
      </dialog>
      <header className="top">
        <div className="wrap top-inner">
          <button className="mobile-menu" type="button" aria-expanded={drawerOpen} aria-label="Menu"
            aria-controls="mobile-navigation" onClick={() => { drawer.current?.showModal(); setDrawerOpen(true); }}>
            <WorkshopIcon name="menu" /></button>
          <span className="workspace-context">{label}</span>
          <div className="top-tools">
            {staff && <button className="btn smallbtn" id="workspace"
              onClick={() => navigateWorkspace(admin ? lastStudentAddress.current : adminHref("overview"))}>
              {admin ? "Student" : "Admin"} <span aria-hidden="true">⇄</span>
            </button>}
            <button className="appearance-button" type="button" aria-label="Dark mode"
              aria-pressed={account.profile.dark_theme} disabled={changingTheme || profileBusy} onClick={() => void changeTheme()}>
              <WorkshopIcon name={account.profile.dark_theme ? "sun" : "moon"} /></button>
            <button className="account" onClick={() => navigate({ page: "profile" })} aria-label="Profile">
              {initials || "N."}
            </button>
          </div>
        </div>
      </header>
      <main id="app" className="page-main" tabIndex={-1}>
        {denied || route.area === "unknown" ? (
          <div className="wrap">
            {header("Workspace", denied ? "Access denied" : "Page not found", "")}
            <p role="alert">{denied ? "You do not have permission to open this section." : "This workspace link is invalid."}</p>
            <button className="btn outline" onClick={() => navigate({ page: "dashboard" })}>Go to Dashboard</button>
          </div>
        ) : active === "profile" && !admin ? (
          <ProfilePage account={account} email={email} onAccount={onAccount} onReload={onReload} onSignOut={onSignOut} onDirtyChange={setProfileBusy} />
        ) : active === "bank" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Question Bank…</p>}>
            <BankWorkspace key={address} entry={practiceEntry} initialTopic={destination?.topic}
              onClearTopic={() => navigateWorkspace(studentHref({ page: "bank" }), true)}
              onSession={sessionOpened} onReturn={leaveSession} />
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
            <Analytics onMock={(id) => navigate({ page: "mocks", id })}
              onPractice={(subject, topic) => navigate(topic ? { page: "bank", topic } : { page: "path", subject })} />
          </Suspense>
        ) : active === "vocab" && !admin ? (
          <Suspense fallback={<p className="wrap" role="status">Loading Vocabulary…</p>}>
            <Vocabulary key={address} resumeId={destination?.id} quickStart={launch?.address === address && launch.quick}
              practiceStates={vocabularyFilters} onPracticeStates={setVocabularyFilters}
              onSession={sessionOpened} onReturn={leaveSession} />
          </Suspense>
        ) : (
          <div className="wrap">
            <div className={admin && active === "overview" ? "page-head studio-heading" : "page-head"}><h1>{label}</h1></div>
            {admin && active === "overview" ? <Suspense fallback={<p role="status">Loading Content Studio…</p>}>
              <AdminStudio publisher={publisher} reports={(refresh) => <Suspense fallback={<p role="status">Loading reports…</p>}>
                <StaffBankWorkspace publisher reportsOnly onReportsChanged={refresh} />
              </Suspense>} />
            </Suspense> : admin && active === "settings" && publisher
              ? <Suspense fallback={<p role="status">Loading settings…</p>}>
                  <AdminSettings owner={account.roles.includes("owner")} />
                </Suspense>
              : admin && active === "students" && publisher
                ? <Suspense fallback={<p role="status">Loading Students…</p>}><StaffStudents owner={account.roles.includes("owner")} /></Suspense>
              : admin && active === "archive"
                ? <Suspense fallback={<p role="status">Loading archive…</p>}><AdminArchive publisher={publisher} /></Suspense>
              : admin && active === "bank"
                ? <Suspense fallback={<p role="status">Loading questions…</p>}>
                    <StaffBankWorkspace key={address} publisher={publisher} initialDraft={selectedDraft} />
                  </Suspense>
                : admin && active === "path" ? (
                  <Suspense fallback={<p role="status">Loading stages…</p>}>
                    <StaffPathWorkspace key={address} publisher={publisher} initialDraft={selectedDraft} initialPath={selectedPath} />
                  </Suspense>
                ) : admin && active === "mocks" ? (
                  <Suspense fallback={<p role="status">Loading mock papers…</p>}>
                    <StaffMockWorkspace key={address} publisher={publisher} initialDraft={selectedDraft} />
                  </Suspense>
                ) : admin && active === "vocab" ? (
                  <Suspense fallback={<p role="status">Loading words…</p>}>
                    <StaffVocabulary key={address} publisher={publisher} initialDraft={selectedDraft} />
                  </Suspense>
                ) : <section className="card"><p role="status">This section is not available yet.</p></section>}
          </div>
        )}
        {error && <p className="wrap" role="alert">{error}</p>}
        {appearanceError && <p className="wrap" role="alert">{appearanceError}</p>}
      </main>
      <footer className="footer">
        <div className="wrap row between">
          <span>NUEThub · Independent preparation workspace</span>
          <span>No affiliation with NU</span>
        </div>
      </footer>
    </div>
  );
}
