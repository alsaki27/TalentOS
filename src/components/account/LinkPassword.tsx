"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { send } from "./api";

/** The page behind a reset or invite link. The token sits after "#". */
export default function LinkPassword({ kind }: { kind: "reset" | "invite" }) {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    setToken(value);
    if (kind === "invite" && value) {
      void send("/api/auth/invite", "POST", { token: value }).then(({ ok, data, error }) => {
        if (ok) { setName(data.display_name); setEmail(data.email); } else setError(error);
      });
    }
  }, [kind]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (token && password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    const result = token
      ? await send(`/api/auth/${kind}`, "POST", { token, password })
      : await send("/api/auth/forgot", "POST", { email });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setDone(token ? "Your password is set. You can sign in now." : result.data.message);
  }

  if (token === null) return <div className="auth-shell"><div className="auth-card">Loading...</div></div>;
  const title = kind === "invite" ? "Set up your account" : token ? "Choose a new password" : "Reset your password";

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div>
          <h1>TalentOS</h1>
          <p className="muted">{title}</p>
          {kind === "invite" && email && <p className="muted">{name} · {email}</p>}
        </div>
        {!done && !token && kind === "reset" && (
          <div className="field-group">
            <label>Email</label>
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        )}
        {!done && token && (
          <>
            <div className="field-group">
              <label>New password</label>
              <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field-group">
              <label>Confirm password</label>
              <input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
        {done ? <p className="form-success">{done}</p> : (
          <button className="btn-primary auth-submit" type="submit" disabled={busy}>
            {busy ? "Working..." : token ? "Save password" : "Send reset link"}
          </button>
        )}
        <Link href="/login">Back to sign in</Link>
      </form>
    </div>
  );
}
