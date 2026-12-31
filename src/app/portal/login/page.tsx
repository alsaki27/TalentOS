"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import PortalLogo from "../PortalLogo";

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.7-1.57 2.7-3.88 2.7-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.9-2.26c-.8.54-1.84.86-3.06.86-2.35 0-4.34-1.59-5.05-3.72H.9v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.95 10.7A5.4 5.4 0 0 1 3.67 9c0-.59.1-1.17.28-1.7V4.97H.9A9 9 0 0 0 0 9c0 1.45.35 2.83.9 4.03l3.05-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.46 3.44 1.35l2.58-2.58A8.6 8.6 0 0 0 9 0 9 9 0 0 0 .9 4.97l3.05 2.33C4.66 5.17 6.65 3.58 9 3.58Z" />
    </svg>
  );
}

export default function PortalLoginPage() {
  return (
    <Suspense fallback={<div className="portal-auth-shell"><div className="portal-auth-card"><div className="portal-skeleton" style={{ height: 200 }} /></div></div>}>
      <PortalLoginForm />
    </Suspense>
  );
}

function PortalLoginForm() {
  const searchParams = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaMode, setMfaMode] = useState<"totp" | "recovery">("totp");
  const [forgot, setForgot] = useState(false);
  const [forgotMessage, setForgotMessage] = useState("");

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    setLoading(true);
    setForgotMessage("");
    setError("");
    try {
      const res = await fetch("/api/portal/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error();
      setForgotMessage("If an account exists, check your portal email for the latest reset link. It expires in 30 minutes.");
    } catch {
      setError("Could not request a reset link. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const err = searchParams?.get("error");
    if (searchParams?.get("mfa") === "1") setMfaRequired(true);
    if (err === "no_account") setError("No portal account is linked to that Google account. Use your invite link first.");
    else if (err) setError("Could not sign in with Google. Please try again.");
  }, [searchParams]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    const fields = new FormData(event.currentTarget);
    try {
      const res = await fetch("/api/portal/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: fields.get("email"), password: fields.get("password") }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "Could not sign in. Please try again.");
        return;
      }
      if (data.mfaRequired) { setMfaRequired(true); return; }
      window.location.replace("/portal");
    } catch {
      setError("Could not reach the portal. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    const res = await fetch("/api/portal/auth/mfa/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: mfaCode }),
    });
    setLoading(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not verify authenticator code.");
      return;
    }
    window.location.replace("/portal");
  }

  return (
    <div className="portal-auth-shell">
      <form className="portal-auth-card" onSubmit={forgot ? requestReset : (mfaRequired ? verifyMfa : submit)}>
        <div className="portal-logo">
          <PortalLogo />
          <span className="portal-logo-text">Skarion</span>
        </div>

        <div>
          <h1 className="portal-h1">{forgot ? "Reset your password" : (mfaRequired ? "Verify your identity" : "Welcome back")}</h1>
          <p className="portal-sub">{mfaRequired
            ? mfaMode === "totp"
              ? "Enter the 6-digit code from Google Authenticator."
              : "Enter one of your one-time recovery codes."
            : "Sign in to track your job search."}</p>
        </div>

        {!mfaRequired && <div className="portal-field">
          <label htmlFor="portal-email">Email</label>
          <input id="portal-email" name="email" type="email" autoComplete="username" required />
        </div>}

        {!mfaRequired && !forgot && <div className="portal-field">
          <label htmlFor="portal-password">Password</label>
          <input
            key="current-password"
            id="portal-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
          />
          <button type="button" className="portal-btn portal-btn-google" onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? "Hide password" : "Show password"}
          </button>
        </div>}

        {mfaRequired && <div className="portal-field">
          <label>{mfaMode === "totp" ? "Authenticator code" : "Recovery code"}</label>
          <input
            inputMode={mfaMode === "totp" ? "numeric" : "text"}
            autoComplete="one-time-code"
            maxLength={mfaMode === "totp" ? 6 : 19}
            value={mfaCode}
            onChange={(e) => setMfaCode(
              mfaMode === "totp"
                ? e.target.value.replace(/\D/g, "").slice(0, 6)
                : e.target.value.toUpperCase().replace(/[^A-F0-9-]/g, "").slice(0, 19)
            )}
            placeholder={mfaMode === "totp" ? "123456" : "ABCD-EF01-2345-6789"}
            required
          />
          <button
            type="button"
            className="portal-btn portal-btn-google"
            onClick={() => { setMfaMode((mode) => mode === "totp" ? "recovery" : "totp"); setMfaCode(""); setError(""); }}
          >
            {mfaMode === "totp" ? "Use a recovery code" : "Use Google Authenticator"}
          </button>
        </div>}

        {error && <p role="alert" className="portal-error">{error}</p>}

        <button className="portal-btn portal-btn-primary" type="submit" disabled={loading}>
          {forgot ? (loading ? "Sending…" : "Send reset link") : (loading ? "Signing in…" : "Sign in")}
        </button>

        {!mfaRequired && <div className="portal-divider"><span>or</span></div>}

        {!mfaRequired && !forgot && <button type="button" className="portal-btn portal-btn-google" onClick={() => { setForgot(true); setError(""); setShowPassword(false); }}>Forgot password?</button>}
        {forgotMessage && <p className="portal-sub">{forgotMessage}</p>}
        {forgot && <button type="button" className="portal-btn portal-btn-google" onClick={() => { setForgot(false); setError(""); setForgotMessage(""); }}>Back to sign in</button>}
        {!mfaRequired && !forgot && <a href="/api/portal/auth/google/start" className="portal-btn portal-btn-google">
          <GoogleIcon />
          Continue with Google
        </a>}

        <p className="portal-footnote">
          Don&apos;t have access yet? Ask your recruiter for an invite link.
        </p>
      </form>
    </div>
  );
}
