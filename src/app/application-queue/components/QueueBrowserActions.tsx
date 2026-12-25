"use client";

import { portalDestination } from "@/server/services/portalAccessPolicy";
import { ManualPacket } from "./ManualPacket";
import { PreparationExplanation } from "./PreparationExplanation";
import { browserQueueJobUrl, manualBrowserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";
import { handoffHold, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import type { ApplicationRouteProjection } from "@/lib/aiApplyQueueDisplay";
import { AiApplyDialog, HandoffSummary } from "../../ai-apply-queue/AiApplyActivity";
import { LinkedInWorkerActions, type RegisteredBrowserWorker } from "./LinkedInWorkerActions";

export interface BrowserActionTicket {
  id: string;
  ai_apply?: AiApplyActivity | null;
  ai_apply_enrolled?: boolean;
  ai_apply_manual_handoff_enabled?: boolean;
  ai_apply_manual_packet_enabled?: boolean;
  ai_apply_scoped_routes?: boolean;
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

function queueablePosting(source: string | null | undefined) {
  if (!source) return false;
  try {
    const url = new URL(source);
    return url.protocol === "https:" && url.href === source && url.pathname !== "/" && !url.username && !url.password &&
      !url.hash && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) &&
      !/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname) && url.hostname.includes(".");
  } catch { return false; }
}

export function QueueBrowserActions({ item, aiEnabled, workers, onQueued, onReconciled, onHandoffChange, allowReprint }: {
  allowReprint?: boolean;
  item: BrowserActionTicket;
  aiEnabled: boolean;
  workers: RegisteredBrowserWorker[] | null;
  onQueued: () => void;
  onReconciled: () => void;
  onHandoffChange: (message?: string) => void;
}) {
  if (!item.candidates) return null;
  const activity = aiEnabled ? item.ai_apply : null;
  const routeEnabled = item.jobs?.application_routes_enabled === true;
  const route = item.jobs?.application_route;
  const posting = ((routeEnabled ? route?.effectiveApplicationUrl : null) ?? item.jobs?.apply_url?.trim()) || item.jobs?.source_url;
  const enrolled = aiEnabled && item.ai_apply_enrolled === true;
  const routeVerified = !routeEnabled || route?.destinationStatus === "verified";
  const linkedIn = Boolean(routeVerified && (routeEnabled
    ? route?.routeKind === "board_native" && browserQueueJobUrl(item.jobs?.source_url)
    : enrolled ? browserQueueJobUrl(posting) : manualBrowserQueueJobUrl(posting)));
  const ready = item.candidates.status === "active" && item.candidates.pipeline_stage === "applying" &&
    item.jobs?.is_active && !item.applied_at && !item.ae_applied_at &&
    ["ready_for_application", "assigned", "in_progress", "stacked"].includes(item.status) &&
    (item.effective_application_stage ?? item.ae_stage) === "ready_for_application";
  const reviewed = item.review_status === "approved" || (item.review_status === "not_required" && Boolean(item.ae_reviewed_at));
  const retryRoutingBlock = !handoffHold(activity) && activity?.status === "routing_blocked" && !activity.requestId && !activity.submissionStartedAt;
  const canHandoff = Boolean(aiEnabled && item.ai_apply_manual_handoff_enabled && ready && reviewed &&
    !(item.ai_apply_manual_packet_enabled && activity?.reason==="manual_takeover") &&
    item.source_type !== "custom_interview" && route?.routeKind !== "closed" && (!activity || retryRoutingBlock));
  const scopedRoute = item.ai_apply_scoped_routes===true;
  const humanRoute = scopedRoute && (route?.routeKind==="board_native" ||
    (route?.routeKind==="external" && routeVerified && portalDestination(route.destinationUrl)==="human_only"));
  const employerHandoff = !humanRoute && canHandoff && queueablePosting(posting) && (!scopedRoute ||
    (routeVerified && (route?.routeKind==="external" || route?.routeKind==="direct_site")));
  const legacyPrepare = !scopedRoute && !routeEnabled && !enrolled && !activity && ready && linkedIn &&
    ["approved", "not_required"].includes(item.review_status);

  // Only what the row already holds: no extra request or query for the queue.
  // Site and PC checks need the database, so the panel below covers those.
  const atReady = (item.effective_application_stage ?? item.ae_stage) === "ready_for_application" &&
    !item.applied_at && !item.ae_applied_at;
  const notPickedUp = !aiEnabled || !atReady || activity || item.ai_apply_enrolled === undefined ? null
    : !item.ai_apply_enrolled ? "not in the AI Apply pilot"
    : item.source_type === "custom_interview" || !["ready_for_application", "assigned", "in_progress", "stacked"].includes(item.status)
      ? "ticket status is not eligible"
    : !reviewed ? "review is not recorded"
    : item.candidates.status !== undefined && (item.candidates.status !== "active" || item.candidates.pipeline_stage !== "applying")
      ? "candidate is not active and Applying"
    : item.jobs?.is_active === false ? "job is closed" : null;

  return <>
    {notPickedUp && <div className="queue-stage-meta">AI Apply will not pick this up: {notPickedUp}.</div>}
    {activity?.handoff && ready && <HandoffSummary activity={activity} compact />}
    {aiEnabled && humanRoute && ready && reviewed &&
      <div className="queue-stage-meta">Apply on site · Human action needed</div>}
    {aiEnabled && item.ai_apply_manual_packet_enabled && ready && reviewed && route?.routeKind!=="closed" &&
      item.source_type!=="custom_interview" && <ManualPacket key={"packet-"+item.id} id={item.id} onChange={()=>onHandoffChange()}/>}
    {aiEnabled && (item.effective_application_stage ?? item.ae_stage) === "ready_for_application" &&
      !item.applied_at && !item.ae_applied_at && !activity?.requestId &&
      <PreparationExplanation key={item.id} id={item.id} />}
    {(activity || employerHandoff) && <AiApplyDialog activity={activity ?? null} candidateId={item.candidates.id}
      applicationId={item.id} jobId={item.jobs?.id} job={item.jobs} title={item.jobs?.title ?? "Application activity"}
      staffActionsAllowed={(item.effective_application_stage ?? item.ae_stage) === "ready_for_application" && !item.applied_at && !item.ae_applied_at}
      onReconciled={onReconciled} onHandoffChange={onHandoffChange} allowHandoff={employerHandoff}
      retryHandoff={Boolean(activity && retryRoutingBlock)} allowReprint={allowReprint && !linkedIn} onQueued={onQueued} />}
    {legacyPrepare && workers && <LinkedInWorkerActions applicationId={item.id} candidateId={item.candidates.id} workers={workers} />}
  </>;
}
