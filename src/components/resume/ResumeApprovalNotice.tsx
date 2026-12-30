"use client";

import { useCallback, useEffect, useState } from "react";

/** Tells the editor that the saved résumé has no approved PDF, and lets them approve it here. */
export function ResumeApprovalNotice({ applicationId, saveStatus }: { applicationId: string; saveStatus: string }) {
  const [state, setState] = useState<{ needsApproval: boolean; revision?: string; updating?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/applications/${applicationId}/resume-approval`;

  const check = useCallback(async () => {
    const res = await fetch(url).catch(() => null);
    setState(res?.ok ? await res.json() : null);
  }, [url]);

  useEffect(() => {
    if (saveStatus === "saving") return;
    setError("");
    void check();
  }, [check, saveStatus]);

  async function approve() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: state?.revision }),
      });
      if (!res.ok) setError((await res.json().catch(() => null))?.error || "Could not approve the résumé.");
      await check();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!state?.needsApproval) return null;
  return (
    <div className="card" role="alert" style={{ marginBottom: 16, borderColor: "var(--warn)" }}>
      {state.updating ? (
        <>The approved PDF is updating. <button className="btn" onClick={() => void check()}>Check again</button></>
      ) : (
        <>
          <strong>PDF approval cancelled.</strong> This saved résumé has no approved PDF, so the ticket cannot move on. Review it, then approve it here.{" "}
          <button className="btn-primary" onClick={() => void approve()} disabled={busy || saveStatus === "saving"}>
            {busy ? "Approving…" : "Approve this résumé"}
          </button>
        </>
      )}
      {error && <div className="form-error">{error}</div>}
    </div>
  );
}
