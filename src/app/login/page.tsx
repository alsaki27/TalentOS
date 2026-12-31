"use client";

import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { rememberAnswerAtLogin } from "@/lib/candidateAnswerNavigation";
import SignInCode from "@/components/account/SignInCode";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-shell"><div className="auth-card">Loading...</div></div>}>
      <AuthForm />
    </Suspense>
  );
}

function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = useMemo(() => searchParams?.get("next") || "/jobs", [searchParams]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [accounts, setAccounts] = useState(false);
  const [codeStep, setCodeStep] = useState<{ emailSent: boolean } | null>(null);

  useEffect(() => {
    fetch("/api/auth/options")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setAccounts(Boolean(data?.accounts)))
      .catch(() => setAccounts(false));
  }, []);

  useEffect(() => {
    // Google sign-in returns here when a code is still needed.
    if (searchParams?.get("step") === "code") setCodeStep({ emailSent: true });
  }, [searchParams]);

  useEffect(() => {
    if (window.location.hash.startsWith("#question=") || window.location.hash === "#application-readiness") {
      try { rememberAnswerAtLogin(window.sessionStorage,nextPath,window.location.hash); } catch { /* Storage disabled. */ }
    }
  },[nextPath]);

  useEffect(() => {
    const authError = searchParams?.get("error");
    if (authError) {
      setError(authError);
    }
  }, [searchParams]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    let res: Response;
    try {
      res = await fetch("/api/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      setLoading(false);
      setError("The sign-in service could not be reached. Please disable browser blocking for this site and try again.");
      return;
    }

    setLoading(false);
    if (!res.ok) {
      // Candidate accounts use their isolated portal session. Trying this only
      // after staff auth fails preserves staff auth and keeps the two cookies
      // completely separate.
      try {
        const candidateRes = await fetch("/api/portal/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
        if (candidateRes.ok) {
          router.push("/portal");
          router.refresh();
          return;
        }
      } catch {
        // Fall through to the normal staff sign-in error below.
      }
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not sign in.");
      return;
    }

    const signedIn = await res.json().catch(() => null);
    if (signedIn?.codeRequired) {
      setCodeStep({ emailSent: signedIn.emailSent !== false });
      return;
    }

    router.push(nextPath);
    router.refresh();
  }

  const googleHref = useMemo(
    () => `/api/auth/google/start?next=${encodeURIComponent(nextPath)}`,
    [nextPath]
  );

  if (codeStep) {
    return <SignInCode emailSent={codeStep.emailSent} onSignedIn={() => { router.push(nextPath); router.refresh(); }} />;
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div>
          <h1>TalentOS</h1>
          <p className="muted">
            Sign in to continue into the TalentOS workspace.
          </p>
        </div>

        <div className="field-group">
          <label>Email</label>
          <input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </div>

        <div className="field-group">
          <label>Password</label>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </div>

        {error && <p className="form-error">{error}</p>}

        <button className="btn-primary auth-submit" type="submit" disabled={loading}>
          {loading ? "Signing in..." : "Sign in"}
        </button>

        <a href={googleHref} className="btn auth-submit" style={{ textAlign: "center" }}>
          Continue with Google
        </a>

        {accounts && <a href="/reset-password" style={{ textAlign: "center" }}>Forgot your password?</a>}

        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          Staff accounts are created by a TalentOS administrator. The first administrator signs in with the verified Google account configured for initial setup.
        </p>
      </form>
    </div>
  );
}
