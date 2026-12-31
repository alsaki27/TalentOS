"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import PortalLogo from "../../PortalLogo";

export default function PortalInvitePage({ params }: { params: { token: string } }) {
  const [status, setStatus] = useState<"loading" | "ready" | "invalid" | "claimed">("loading");
  const [name, setName] = useState("");
  const [defaultEmail, setDefaultEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/portal/invite/${params.token}`, { signal: controller.signal, cache: "no-store" })
      .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (controller.signal.aborted) return;
        if (!ok) {
          setStatus("invalid");
          return;
        }
        if (data.alreadyClaimed) {
          setStatus("claimed");
          return;
        }
        setName(data.name || "");
        setDefaultEmail(data.email || "");
        setStatus("ready");
      })
      .catch(() => { if (!controller.signal.aborted) setStatus("invalid"); });
    return () => controller.abort();
  }, [params.token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");

    // Mobile password managers can fill the controls without firing React change events.
    const form = event.currentTarget;
    const fields = new FormData(form);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    const confirmPassword = String(fields.get("confirmPassword") ?? "");
    if (!email || form.querySelector<HTMLInputElement>("#invite-email")?.validity.typeMismatch) {
      setError("Enter a valid email address.");
      form.querySelector<HTMLInputElement>("#invite-email")?.focus();
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      form.querySelector<HTMLInputElement>("#invite-password")?.focus();
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      form.querySelector<HTMLInputElement>("#invite-confirm")?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/portal/invite/${params.token}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, confirmPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok !== true) {
        setError(data?.error || "Could not set up your account.");
        return;
      }

      // Start a fresh authenticated navigation once the session cookie has been set.
      window.location.replace(data.mfaRequired ? "/portal/login?mfa=1" : "/portal");
    } catch {
      setError("Could not reach the portal. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="portal-auth-shell">
        <div className="portal-auth-card">
          <div className="portal-skeleton" style={{ height: 20, width: "60%" }} />
          <div className="portal-skeleton" style={{ height: 14, width: "80%" }} />
          <div className="portal-skeleton" style={{ height: 44 }} />
          <div className="portal-skeleton" style={{ height: 44 }} />
          <div className="portal-skeleton" style={{ height: 44 }} />
        </div>
      </div>
    );
  }
  if (status === "invalid") {
    return (
      <div className="portal-auth-shell">
        <div className="portal-auth-card">
          <div className="portal-logo"><PortalLogo /><span className="portal-logo-text">Skarion</span></div>
          <h1 className="portal-h1">Invite link not found</h1>
          <p className="portal-sub">This link is invalid or has expired. Ask your recruiter for a new one.</p>
        </div>
      </div>
    );
  }
  if (status === "claimed") {
    return (
      <div className="portal-auth-shell">
        <div className="portal-auth-card">
          <div className="portal-logo"><PortalLogo /><span className="portal-logo-text">Skarion</span></div>
          <h1 className="portal-h1">Account already set up</h1>
          <p className="portal-sub">This invite has already been used.</p>
          <Link href="/portal/login" className="portal-btn portal-btn-primary">Go to sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="portal-auth-shell">
      <form className="portal-auth-card" onSubmit={submit} noValidate>
        <div className="portal-logo">
          <PortalLogo />
          <span className="portal-logo-text">Skarion</span>
        </div>

        <div>
          <h1 className="portal-h1">Welcome{name ? `, ${name}` : ""}</h1>
          <p className="portal-sub">Set up your account to track your applications, interviews, and updates in one place.</p>
        </div>

        <div className="portal-field">
          <label htmlFor="invite-email">Email</label>
          <input id="invite-email" name="email" type="email" autoComplete="username" defaultValue={defaultEmail} required />
        </div>

        <div className="portal-field">
          <label htmlFor="invite-password">Password</label>
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            id="invite-password"
            name="password"
            aria-describedby="password-hint"
            required
          />
          <small id="password-hint" className="portal-footnote">Use at least 8 characters.</small>
        </div>

        <div className="portal-field">
          <label htmlFor="invite-confirm">Confirm password</label>
          <input
            type="password"
            autoComplete="new-password"
            id="invite-confirm"
            name="confirmPassword"
            required
          />
        </div>

        {error && <p className="portal-error" role="alert">{error}</p>}

        <button className="portal-btn portal-btn-primary" type="submit" disabled={submitting}>
          {submitting ? "Setting up…" : "Create account"}
        </button>

        <p className="portal-footnote">
          Default email on file: {defaultEmail || "none"}. You can use a different one above.
        </p>
      </form>
    </div>
  );
}
