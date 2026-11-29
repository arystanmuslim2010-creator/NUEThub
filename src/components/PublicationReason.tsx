import type { ReactNode } from "react";

export function PublicationReason({ children }: { children?: ReactNode }) {
  return <details>
    <summary>Advanced Settings</summary>
    <label className="field">Reason for sensitive changes<textarea name="reason" minLength={6} maxLength={500} /></label>
    {children}
  </details>;
}
