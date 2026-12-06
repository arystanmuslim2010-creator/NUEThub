// Navigation marks from reference-source/workshop/shell/main.js.
const marks = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1.2" /><rect x="14" y="3" width="7" height="7" rx="1.2" />
    <rect x="3" y="14" width="7" height="7" rx="1.2" /><rect x="14" y="14" width="7" height="7" rx="1.2" /></>,
  practice: <><circle cx="5" cy="19" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="5" r="2" /><path d="m6.5 17.5 4-4m3-3 4-4" /></>,
  bank: <><rect x="5" y="3" width="14" height="18" rx="1.4" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
  mock: <><rect x="5" y="5" width="14" height="16" rx="1.4" /><path d="M9 3h6v4H9zM9 13l2 2 4-4" /></>,
  analytics: <path d="M4 20h16M7 16v-5m5 5V5m5 11V8" />,
  vocabulary: <path d="M12 5v15M12 5C8 2 3 4 3 4v15c4-2 7-1 9 1 2-2 5-3 9-1V4s-5-2-9 1Z" />,
  profile: <><circle cx="12" cy="7" r="3.4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></>,
  report: <path d="M12 3 3 20h18L12 3Zm0 6v5m0 3h.01" />,
  archive: <><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /><circle cx="12" cy="12" r="8" /></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16m5-11-3 3 3 3" /></>,
  expand: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16m2-11 3 3-3 3" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M16 16l4 4" /></>,
  moon: <path d="M20 15.2A8.5 8.5 0 0 1 8.8 4 8.6 8.6 0 1 0 20 15.2Z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" /></>,
};

export function WorkshopIcon({ name }: { name: keyof typeof marks }) {
  return <svg className="workshop-icon" width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{marks[name]}</svg>;
}
