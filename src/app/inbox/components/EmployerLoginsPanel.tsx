"use client";

import { useCallback, useEffect, useState } from "react";

interface SavedLogin {
  id: string;
  site: string;
  loginEmail: string;
  state: string;
  usesDefault: boolean | null;
  savedBy: string;
  savedAt: string;
}
type Kind = "signup" | "reset" | "login";
const kindLabel: Record<Kind, string> = { signup: "I created this account", reset: "I reset its password", login: "I signed in to it" };

/** Staff save the login they used on a job site here, so nobody has to reset it again. Passwords are never shown. */
export function EmployerLoginsPanel({ candidates }: { candidates: { id: string; name: string }[] }) {
  const [candidateId, setCandidateId] = useState("");
  const [site, setSite] = useState("");
  const [kind, setKind] = useState<Kind>("signup");
  const [useDefault, setUseDefault] = useState(true);
  const [password, setPassword] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [logins, setLogins] = useState<SavedLogin[]>([]);
  const [defaultSet, setDefaultSet] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!candidateId) { setLogins([]); return; }
    try {
      const response = await fetch(`/api/candidates/${candidateId}/employer-logins`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load saved logins.");
      setLogins(data.logins || []);
      setDefaultSet(data.defaultPasswordSet !== false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load saved logins.");
    }
  }, [candidateId]);

  useEffect(() => { void load(); }, [load]);
  // Without a default in TalentOS the password has to be typed.
  useEffect(() => { if (!defaultSet) setUseDefault(false); }, [defaultSet]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true); setMessage(""); setError("");
    try {
      const response = await fetch(`/api/candidates/${candidateId}/employer-logins`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site, kind, ...(useDefault ? { useDefault: true } : { password }), ...(loginEmail.trim() && { loginEmail: loginEmail.trim() }) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The login was not saved.");
      setMessage(`Saved the login for ${data.site} (${data.loginEmail}).`);
      setSite(""); setPassword("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The login was not saved.");
    } finally { setSaving(false); }
  }

  return <section aria-label="Job site logins" className="card" style={{ display: "grid", gap: 10, padding: 14 }}>
    <strong>Save a job site login</strong>
    <p className="muted" style={{ margin: 0 }}>After you create an account, reset a password or sign in on a job site, save it here. The worker and the next person can then open the same account without another reset.</p>
    <form onSubmit={save} style={{ display: "grid", gap: 8 }}>
      <select className="input" aria-label="Candidate" value={candidateId} required
        onChange={event => { setCandidateId(event.target.value); setMessage(""); }}>
        <option value="">Choose the candidate</option>
        {[...candidates].sort((a, b) => a.name.localeCompare(b.name)).map(person =>
          <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
      <input className="input" type="url" required aria-label="Job site link" placeholder="Paste the job posting or sign-in link (https://...)"
        value={site} onChange={event => setSite(event.target.value)} />
      <select className="input" aria-label="What you did" value={kind} onChange={event => setKind(event.target.value as Kind)}>
        {Object.entries(kindLabel).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>
      <input className="input" type="email" aria-label="Login email" autoComplete="off"
        placeholder="Login email, only if different from the candidate's profile email"
        value={loginEmail} onChange={event => setLoginEmail(event.target.value)} />
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={useDefault} disabled={!defaultSet} onChange={event => setUseDefault(event.target.checked)} />
        I used the default password{!defaultSet && " (not set in TalentOS yet)"}
      </label>
      {!useDefault && <input className="input" type="password" required minLength={8} aria-label="Password used" autoComplete="new-password"
        placeholder="Password used on the site" value={password} onChange={event => setPassword(event.target.value)} />}
      <div><button className="btn" type="submit" disabled={saving || !candidateId}>{saving ? "Saving…" : "Save login"}</button></div>
    </form>
    {message && <div className="alert success" role="status">{message}</div>}
    {error && <div className="alert error" role="alert">{error}</div>}
    {candidateId && (logins.length === 0 ? <p className="muted" style={{ margin: 0 }}>No logins saved for this candidate yet.</p> :
      <div style={{ display: "grid", gap: 6 }}>
        {logins.map(login => <div key={login.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span>{login.site.replace(/^https:\/\//, "")} · {login.loginEmail} · {login.usesDefault === true ? "default password"
            : login.usesDefault === false ? "different password, saved for the worker" : "password saved"}</span>
          <span className="muted">{login.state === "confirmed" ? "Proven to work" : "Not yet proven"} · {login.savedBy} · {new Date(login.savedAt).toLocaleDateString()}</span>
        </div>)}
      </div>)}
  </section>;
}
