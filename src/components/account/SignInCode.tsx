"use client";

import { FormEvent, useState } from "react";
import { send } from "./api";

export default function SignInCode({ emailSent, onSignedIn }: { emailSent: boolean; onSignedIn: () => void }) {
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(emailSent ? "" : "The email could not be sent. Use your authenticator app or ask an admin for a one-time code.");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await send("/api/auth/code", "POST", { code, remember });
    setBusy(false);
    if (result.ok) onSignedIn();
    else setError(result.error);
  }

  async function resend() {
    setError("");
    setNotice("");
    const result = await send("/api/auth/code/resend", "POST", {});
    if (result.ok) setNotice("A new code is on its way.");
    else setError(result.error);
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div>
          <h1>TalentOS</h1>
          <p className="muted">Enter the code we emailed you.</p>
        </div>
        <div className="field-group">
          <label>Code</label>
          <input inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember this device for 30 days
        </label>
        {error && <p className="form-error">{error}</p>}
        {notice && <p className="form-success">{notice}</p>}
        <button className="btn-primary auth-submit" type="submit" disabled={busy}>{busy ? "Checking..." : "Continue"}</button>
        <button className="btn auth-submit" type="button" onClick={resend}>Send a new code</button>
        <a href="/login">Back to sign in</a>
      </form>
    </div>
  );
}
