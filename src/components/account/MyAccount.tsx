"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { send } from "./api";

interface Account {
  enabled: boolean;
  user_id: string;
  display_name: string;
  email: string;
  email_confirmed_at: string | null;
  has_photo: boolean;
  authenticator: boolean;
}

/** Name, photo, email and backup sign-in. Shows nothing while the feature is off. */
export default function MyAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSentTo, setCodeSentTo] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [appCode, setAppCode] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [message, setMessage] = useState({ error: "", success: "" });
  const [photoVersion, setPhotoVersion] = useState(0);

  const load = useCallback(async () => {
    const result = await send("/api/account", "GET");
    if (result.ok && result.data.enabled) {
      setAccount(result.data);
      setName(result.data.display_name);
      setEmail(result.data.email);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(request: ReturnType<typeof send>, success: string) {
    setMessage({ error: "", success: "" });
    const result = await request;
    setMessage({ error: result.error, success: result.ok ? success : "" });
    if (result.ok) await load();
    return result;
  }

  if (!account) return null;

  async function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    const result = await run(send("/api/account/photo", "POST", form), "Photo saved.");
    if (result.ok) setPhotoVersion((value) => value + 1);
  }

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    const changing = email.trim().toLowerCase() !== account!.email.toLowerCase();
    const result = await run(send("/api/account/email", "POST", changing ? { email, password } : {}), "We sent you a code.");
    if (result.ok) setCodeSentTo(result.data.sentTo);
  }

  async function confirmCode(event: FormEvent) {
    event.preventDefault();
    const result = await run(send("/api/account/email", "PUT", { code }), "Email confirmed.");
    if (result.ok) { setCodeSentTo(""); setCode(""); setPassword(""); }
  }

  async function authenticator(event: FormEvent) {
    event.preventDefault();
    if (account!.authenticator) {
      await run(send("/api/account/authenticator", "DELETE", { password: appPassword }), "Authenticator app removed.");
      setAppPassword("");
    } else if (!appSecret) {
      const result = await run(send("/api/account/authenticator", "POST", { password: appPassword }), "");
      if (result.ok) { setAppSecret(result.data.secret); setAppPassword(""); }
    } else {
      const result = await run(send("/api/account/authenticator", "POST", { code: appCode }), "Authenticator app added.");
      if (result.ok) { setAppSecret(""); setAppCode(""); }
    }
  }

  async function signOutEverywhere() {
    const result = await run(send("/api/account/sessions", "DELETE"), "Signed out.");
    if (result.ok) window.location.href = "/login";
  }

  const changing = email.trim().toLowerCase() !== account.email.toLowerCase();

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2 className="section-title">Your details</h2>
      {message.error && <p className="form-error">{message.error}</p>}
      {message.success && <p className="form-success">{message.success}</p>}

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12 }}>
        {account.has_photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="Your profile" src={`/api/account/photo/${account.user_id}?v=${photoVersion}`} width={64} height={64} style={{ borderRadius: "50%", objectFit: "cover" }} />
        ) : (
          <span className="mob-avatar" aria-hidden="true">{account.display_name.charAt(0).toUpperCase()}</span>
        )}
        <label className="btn btn-compact">
          Choose photo
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
        </label>
        {account.has_photo && <button type="button" className="btn btn-compact" onClick={() => void run(send("/api/account/photo", "DELETE"), "Photo removed.")}>Remove</button>}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void run(send("/api/account", "PATCH", { display_name: name }), "Name saved."); }}>
        <div className="field-group">
          <label>Name</label>
          <input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn-primary" type="submit">Save name</button>
      </form>

      <form onSubmit={sendCode} style={{ marginTop: 16 }}>
        <div className="field-group">
          <label>Email {account.email_confirmed_at && !changing ? "(confirmed)" : "(not confirmed)"}</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {changing && (
          <div className="field-group">
            <label>Current password</label>
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        {(changing || !account.email_confirmed_at) && <button className="btn-primary" type="submit">Email me a code</button>}
      </form>
      {codeSentTo && (
        <form onSubmit={confirmCode} style={{ marginTop: 8 }}>
          <div className="field-group">
            <label>Code sent to {codeSentTo}</label>
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <button className="btn-primary" type="submit">Confirm</button>
        </form>
      )}

      <form onSubmit={authenticator} style={{ marginTop: 16 }}>
        <h3 className="section-title">Authenticator app (backup)</h3>
        <p className="muted">Optional. It gives you a sign-in code even when email is down.</p>
        {appSecret && !account.authenticator ? (
          <>
            <p>Add this key to your app: <code>{appSecret}</code></p>
            <div className="field-group">
              <label>Code from the app</label>
              <input inputMode="numeric" required value={appCode} onChange={(e) => setAppCode(e.target.value)} />
            </div>
          </>
        ) : (
          <div className="field-group">
            <label>Current password</label>
            <input type="password" autoComplete="current-password" required value={appPassword} onChange={(e) => setAppPassword(e.target.value)} />
          </div>
        )}
        <button className="btn" type="submit">{account.authenticator ? "Remove app" : appSecret ? "Finish" : "Set up app"}</button>
      </form>

      <button type="button" className="btn-danger" style={{ marginTop: 16 }} onClick={signOutEverywhere}>Sign out everywhere</button>
    </div>
  );
}
