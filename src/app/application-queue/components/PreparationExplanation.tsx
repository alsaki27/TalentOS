"use client";

import { useEffect, useState } from "react";
import { aiApplyReason } from "@/lib/aiApplyQueueDisplay";
import type { explainPreparation } from "@/server/services/aiApplyRoutingService";

type Explanation = Awaited<ReturnType<typeof explainPreparation>>;
const messages: Record<string, string> = {
  automation_paused: "AI Apply is paused. Leave the ticket in its current stage.",
  worker_busy: "The PC or this candidate’s profile is busy. Wait for a free slot.",
  worker_scheduled: "The lab PC is outside its working hours. Wait for its next shift.",
  worker_offline: "The assigned PC has no recent check-in. Check the worker on the lab PC.",
  linkedin_submit_worker_unavailable: "No compatible PC is available for this LinkedIn route. Ask a lab operator to check the profile and permissions.",
  linkedin_browser_submission_unavailable: "This LinkedIn route is unavailable for automatic pickup. Review the employer link.",
  application_route_worker_unavailable: "No recent worker offers this verified site for this candidate.",
  application_route_unresolved: "Staff need to verify the application destination.",
  application_route_platform_not_qualified: "The verified destination does not have a reviewed preparation policy.",
  application_route_closed: "The application destination is closed.",
  posting_closed: "The job is no longer active.",
  staff_handoff_changed: "The last run needs staff attention. Check the ticket history before retrying.",
};

export function PreparationChecks({ data }: { data: Explanation }) {
  const { checks: c, reason } = data;
  const items = [
    ["Ready stage and status", c.stage], ["Review", c.review], ["Active reviewer", c.reviewer],
    ["Candidate active and applying", c.candidate], ["Active job and employer", c.job],
    ["Approved PDF storage record", c.pdf], ["Automatic enrollment", c.enrolled], ["Site policy", c.policy],
    ["Automation running", !c.paused],
  ] as const;
  return <div className="queue-stage-meta">
    <strong>{reason ? messages[reason] ?? aiApplyReason(reason) : "Ready for the next eligible worker check."}</strong>
    <div>Next owner — {data.owner}</div>
    {data.portalCaseId && <div>Portal case — <code>{data.portalCaseId}</code></div>}
    <div>Source — {data.source ?? "Unverified"}</div>
    <div>Destination — {data.destination ?? "Unverified"}</div>
    <ul>{items.map(([label,ok]) => <li key={label}>{label} — {ok ? "Yes" : "No"}</li>)}</ul>
    <div>Eligible PCs — {c.workers > 1 ? "Multiple, select one" : c.workers}</div>
    {c.availability && c.availability !== reason && <div>{messages[c.availability]}</div>}
    {data.questionPreflight && <div>
      {data.questionPreflight.approved} of {data.questionPreflight.expected} likely questions have approved answers.
      {" "}Predictions never block pickup.
    </div>}
    <small>Snapshot only. The worker rechecks the profile and PDF before use.</small>
  </div>;
}

export function PreparationExplanation({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Explanation | "error" | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch(`/api/ai-apply-queue/${encodeURIComponent(id)}/readiness`, { cache: "no-store", signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!signal.aborted) setResult(data);
      })
      .catch(() => { if (!signal.aborted) setResult("error"); });
    return () => controller.abort();
  }, [id, open]);
  return <details onToggle={event => {
    setResult(null);
    setOpen(event.currentTarget.open);
  }}>
    <summary>Why isn’t this in AI Apply?</summary>
    <div aria-live="polite">{open && (result === "error" ? "Could not read this ticket. Close and reopen to try again."
      : result ? <PreparationChecks data={result}/> : "Checking ticket…")}</div>
  </details>;
}
