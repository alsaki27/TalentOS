"use client";

import { useEffect, useState } from "react";
import { preparationCheckItems, preparationMessages as messages, preparationReasonText } from "@/lib/preparationExplanation";
import type { explainPreparation } from "@/server/services/aiApplyRoutingService";

type Explanation = Awaited<ReturnType<typeof explainPreparation>>;

export function PreparationChecks({ data }: { data: Explanation }) {
  const { checks: c, reason } = data;
  const items = preparationCheckItems(c);
  return <div className="queue-stage-meta">
    <strong>{reason ? preparationReasonText(reason) : "Ready for the next eligible worker check."}</strong>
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
