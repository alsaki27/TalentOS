"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import PortalLogo from "../../PortalLogo";

export default function PortalInvitePage({ params }: { params: { token: string } }) {
  const router = useRouter();
  const [status, setStatus] = useState<"loading" | "ready" | "invalid" | "claimed">("loading");
  const [name, setName] = useState("");
  const [defaultEmail, setDefaultEmail] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/portal/invite/${params.token}`)
      .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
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
        setEmail(data.email || "");
        setStatus("ready");
      })
      .catch(() => setStatus("invalid"));
  }, [params.token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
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
      if (!res.ok) {
        setError(data.error || "Could not set up your account.");
        return;
      }

      router.replace(data.mfaRequired ? "/portal/login?mfa=1" : "/portal");
      router.refresh();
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
      <form className="portal-auth-card" onSubmit={submit}>
        <div className="portal-logo">
          <PortalLogo />
          <span className="portal-logo-text">Skarion</span>
        </div>

        <div>
          <h1 className="portal-h1">Welcome{name ? `, ${name}` : ""}</h1>
          <p className="portal-sub">Set up your account to track your applications, interviews, and updates in one place.</p>
        </div>

        <div className="portal-field">
          <label>Email</label>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>

        <div className="portal-field">
          <label>Password</label>
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        <div className="portal-field">
          <label>Confirm password</label>
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </div>

        {error && <p className="portal-error">{error}</p>}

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
