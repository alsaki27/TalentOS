"use client";

import { FormEvent, Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

export default function ResetPasswordPage() {
  return (
    <div className="portal-auth-shell">
      <Suspense fallback={<p>Loading reset link…</p>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}

function ResetPasswordForm() {
  const token = useSearchParams()?.get("token");
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (password !== fields.get("confirmation")) {
      setError("Passwords do not match.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/portal/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "Could not change your password. Try again.");
        return;
      }
      setChanged(true);
    } catch {
      setError("Could not confirm the change. Try signing in with your new password.");
    } finally {
      setSaving(false);
    }
  }

  if (!token || changed) return (
    <div className="portal-auth-card">
      <h1 className="portal-h1">{changed ? "Password changed" : "Reset link missing"}</h1>
      <p className="portal-sub">{changed
        ? "Sign in with your portal email and new password."
        : "Open the latest link in your email or request a new one from the sign-in page."}</p>
      <a className="portal-btn portal-btn-primary" href="/portal/login">Go to sign in</a>
    </div>
  );

  return (
    <form className="portal-auth-card" onSubmit={submit} noValidate>
      <h1 className="portal-h1">Choose a new password</h1>
      <div className="portal-field">
        <label htmlFor="new-password">New password (at least 8 characters)</label>
        <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </div>
      <div className="portal-field">
        <label htmlFor="confirm-password">Confirm password</label>
        <input id="confirm-password" name="confirmation" type="password" autoComplete="new-password" required />
      </div>
      {error && <p className="portal-error" role="alert">{error}</p>}
      <button className="portal-btn portal-btn-primary" disabled={saving} type="submit">
        {saving ? "Saving…" : "Save password"}
      </button>
      <Link className="portal-sub" href="/portal/login">Back to sign in</Link>
    </form>
  );
}
