import { useLayoutEffect, useState } from "react";
import { WorkshopIcon } from "../components/WorkshopIcon";

const preferenceKey = "nuethub:public-appearance";

export function PublicAppearance() {
  const [dark, setDark] = useState(() => {
    try { return window.localStorage.getItem(preferenceKey) === "dark"; }
    catch { return false; }
  });

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("redesign-public-dark", dark);
    return () => document.documentElement.classList.remove("redesign-public-dark");
  }, [dark]);

  return <button type="button" className="appearance-button" aria-label="Dark mode" aria-pressed={dark} onClick={() => {
    setDark(!dark);
    try { window.localStorage.setItem(preferenceKey, dark ? "light" : "dark"); }
    catch { /* The current tab can still apply the preference. */ }
  }}><WorkshopIcon name={dark ? "sun" : "moon"} /></button>;
}
