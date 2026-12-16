"use client";

import { browserQueueJobUrl, manualBrowserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";
import type { AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import type { ApplicationRouteProjection } from "@/lib/aiApplyQueueDisplay";
import { AiApplyDialog, AiApplyHandoff } from "../../ai-apply-queue/AiApplyActivity";
import { LinkedInWorkerActions, type RegisteredBrowserWorker } from "./LinkedInWorkerActions";

export interface BrowserActionTicket {
  id: string;
  ai_apply?: AiApplyActivity | null;
  ai_apply_enrolled?: boolean;
  applied_at: string | null;
  ae_applied_at: string | null;
  review_status: string;
  ae_reviewed_at?: string | null;
  status: string;
  ae_stage: string;
  effective_application_stage?: string | null;
  source_type: string | null;
  candidates: { id: string; status?: string; pipeline_stage?: string } | null;
  jobs: { id?: string; title: string; is_active?: boolean; apply_url?: string | null; source_url: string | null;
    application_route?: ApplicationRouteProjection | null; application_routes_enabled?: boolean } | null;
}

function employerPosting(source: string | null | undefined, origins: string[]) {
  if (!source) return false;
  try {
    const url = new URL(source);
    return origins.includes(url.origin) && url.href === source && url.pathname !== "/" && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

export function QueueBrowserActions({ item, aiEnabled, linkedInSubmitEnabled, employerOrigins, workers, onQueued, onReconciled, onHandoffChange }: {
  item: BrowserActionTicket;
  aiEnabled: boolean;
  linkedInSubmitEnabled: boolean;
  employerOrigins: string[];
  workers: RegisteredBrowserWorker[] | null;
  onQueued: () => void;
  onReconciled: () => void;
  onHandoffChange: (message?: string) => void;
}) {
  if (!item.candidates) return null;
  const activity = aiEnabled ? item.ai_apply : null;
  const routeEnabled = item.jobs?.application_routes_enabled === true;
  const route = item.jobs?.application_route;
  const posting = routeEnabled ? route?.effectiveApplicationUrl ?? null : item.jobs?.apply_url?.trim() || item.jobs?.source_url;
  const enrolled = aiEnabled && item.ai_apply_enrolled === true;
  const routeVerified = !routeEnabled || route?.destinationStatus === "verified";
  const linkedIn = Boolean(routeVerified && (routeEnabled
    ? route?.routeKind === "board_native" && browserQueueJobUrl(item.jobs?.source_url)
    : enrolled ? browserQueueJobUrl(posting) : manualBrowserQueueJobUrl(posting)));
  const ready = item.candidates.status === "active" && item.candidates.pipeline_stage === "applying" &&
    item.jobs?.is_active && !item.applied_at && !item.ae_applied_at &&
    ["assigned", "in_progress", "stacked"].includes(item.status) &&
    (item.effective_application_stage ?? item.ae_stage) === "ready_for_application";
  const reviewed = item.review_status === "approved" || (item.review_status === "not_required" && Boolean(item.ae_reviewed_at));
  const canHandoff = Boolean(enrolled && routeVerified && ready && reviewed && item.source_type !== "custom_interview" &&
    !activity);
  const employerHandoff = canHandoff && !linkedIn && employerPosting(posting, employerOrigins);
  const legacyPrepare = !routeEnabled && !enrolled && !activity && ready && linkedIn &&
    ["approved", "not_required"].includes(item.review_status);

  return <>
    {canHandoff && linkedIn && <AiApplyHandoff applicationId={item.id} linkedInSubmit={!routeEnabled && linkedInSubmitEnabled} paused={!linkedInSubmitEnabled && !routeEnabled} onQueued={onQueued} />}
    {(activity || employerHandoff) && <AiApplyDialog activity={activity ?? null} candidateId={item.candidates.id}
      applicationId={item.id} jobId={item.jobs?.id} job={item.jobs} title={item.jobs?.title ?? "Application activity"}
      staffActionsAllowed={(item.effective_application_stage ?? item.ae_stage) === "ready_for_application" && !item.applied_at && !item.ae_applied_at}
      onReconciled={onReconciled} onHandoffChange={onHandoffChange} allowHandoff={employerHandoff} onQueued={onQueued} />}
    {legacyPrepare && workers && <LinkedInWorkerActions applicationId={item.id} candidateId={item.candidates.id} workers={workers} />}
  </>;
}
