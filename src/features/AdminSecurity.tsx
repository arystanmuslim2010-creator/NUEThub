import { useState } from "react";
import { RecentMfa } from "../components/RecentMfa";

export function AdminSecurity() {
  const [verified, setVerified] = useState(false);
  return <section className="card stack">
    <h3>Security</h3>
    <p className="muted">Set up your authenticator here. Once verified, you can publish during this session. Sensitive actions require recent verification.</p>
    {verified ? <p role="status">Authenticator verified for this session.</p> :
      <RecentMfa allowEnrollment onVerified={() => setVerified(true)} />}
  </section>;
}
