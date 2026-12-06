import type { ReactNode } from "react";

export function AdminRowActions({ children }: { children: ReactNode }) {
  return <details className="ad-row-actions">
    <summary className="btn outline smallbtn">Open <span aria-hidden="true">↗</span></summary>
    <div className="ad-row-action-list" onClick={(event) => {
      if (event.target instanceof Element && event.target.closest("button")) {
        const menu = event.currentTarget.closest("details");
        menu.open = false;
        menu.querySelector("summary").focus();
      }
    }}>{children}</div>
  </details>;
}
