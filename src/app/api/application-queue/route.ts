// src/app/api/application-queue/route.ts
// GET -> paginated/filterable assigned/stacked application work tickets

import { NextRequest, NextResponse } from "next/server";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isEasyApplyTagsEnabled } from "@/lib/easyApply";
import { configuredEmployerPolicies, linkedInBrowserEnabled } from "@/server/services/browserWorkerEmployerPolicy";
import { hasAiApplyEnrollment, isAiApplyEnrolled } from "@/server/services/aiApplyEnrollment";
import { refreshAutomationSnapshot } from "@/server/services/automationControls";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { QUEUE_ACTIVITY_WINDOWS, parseQueueSort } from "@/lib/applicationQueueFilters";
import { invalidAiApplyQueueFilters, isAeQueueView, isAiApplyQueueView, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { isKnownJobPlatform } from "@/lib/jobPlatformClassifier";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { listApplicationQueue, listApplicationQueueCandidates } from "@/server/repositories/applicationsRepository";
import { jobApplicationRoutesEnabled } from "@/server/services/jobApplicationRouteProjection";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { context, response } = await requireCurrentUser();
  if (response) return response;

  const url = new URL(req.url);
  const applicationId = url.searchParams.get("applicationId");
  if (applicationId !== null && !SUBMISSION_UUID.test(applicationId)) {
    return NextResponse.json({ error: "Invalid application ticket ID." }, { status: 400 });
  }
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
  const search = (url.searchParams.get("search") || "").trim().replace(/[,()]/g, "");
  const stage = url.searchParams.get("stage") || "";
  const owner = url.searchParams.get("owner") || "";
  const priority = url.searchParams.get("priority") || "";
  const review = url.searchParams.get("review") || "";
  const requestedQcStatus = url.searchParams.get("qc_status") || "";
  const qcStatus = ["not_checked", "qualified", "doubt", "unqualified"].includes(requestedQcStatus)
    ? requestedQcStatus
    : "";
  const view = url.searchParams.get("view") || "all";
  const statsOnly = url.searchParams.get("statsOnly") === "1";
  const deferStats = url.searchParams.get("deferStats") === "1";
  const platform = url.searchParams.get("platform") || "";
  if (platform && platform !== "__unknown__" && !isKnownJobPlatform(platform)) {
    return NextResponse.json({ error: "Invalid job platform filter." }, { status: 400 });
  }
  const routeStatus = url.searchParams.get("routeStatus") || "";
  const routeStatuses = ["verified", "unresolved", "review", "stale", "closed", "unknown"];
  if (routeStatus && !routeStatuses.includes(routeStatus)) return NextResponse.json({ error: "Invalid application route filter." }, { status: 400 });
  const destinationPlatform = url.searchParams.get("destinationPlatform") || "";
  if (destinationPlatform && destinationPlatform !== "__unknown__" && !isKnownJobPlatform(destinationPlatform)) {
    return NextResponse.json({ error: "Invalid destination platform filter." }, { status: 400 });
  }
  const aiView = isAiApplyQueueView(view);
  if (aiView && invalidAiApplyQueueFilters(url.searchParams)) {
    return NextResponse.json({ error: "Invalid AI Apply Queue filters." }, { status: 400 });
  }
  const aeView = isAeQueueView(view);
  if (aeView && !APPLICATION_WORKER_ROLES.includes(context!.profile.role)) {
    return NextResponse.json({ error: "Your role cannot open the AE Queue." }, { status: 403 });
  }
  const candidateId = url.searchParams.get("candidate_id") || "";
  const workMode = url.searchParams.get("work_mode") || "";
  const fitScoreBand = url.searchParams.get("fit_score") || "";
  const timeWindow = url.searchParams.get("time_window") || "";
  const timeWindowMinutes = QUEUE_ACTIVITY_WINDOWS.find((window) => window.value === timeWindow)?.minutes ?? null;
  const sort = parseQueueSort(url.searchParams.get("sort"));
  const sortDirection = url.searchParams.get("direction") === "asc" ? "asc" : "desc";

  try {
    if (url.searchParams.get("options") === "candidates") {
      return NextResponse.json(await listApplicationQueueCandidates());
    }
    if (!statsOnly) await refreshAutomationSnapshot();
    const result = await listApplicationQueue({
      includeItems: !statsOnly,
      includeStats: statsOnly || !deferStats,
      ...(process.env.AI_APPLY_HANDOFF_VIEW_V1==="true" && APPLICATION_WORKER_ROLES.includes(context!.profile.role)
        && {includeHandoffView:true, canOpenPortalCase:["admin","manager"].includes(context!.profile.role)}),
      ...(applicationId && { applicationId }),
      page,
      pageSize,
      search: aiView ? "" : search,
      ...(aiView && { aiApplyFilters: parseAiApplyQueueFilters(url.searchParams) }),
      candidateId,
      stage,
      owner,
      priority,
      review,
      qcStatus,
      view,
      workMode,
      platform,
      routeStatus,
      destinationPlatform,
      fitScoreBand,
      userId: context!.profile.user_id,
      userEmail: context!.profile.email ?? null,
      userDisplayName: context!.profile.display_name ?? null,
      userRole: context!.profile.role,
      timeWindowMinutes,
      sort,
      sortDirection,
    });

    const aiApplyEnabled = isAiApplyQueueEnabled();
    const canRoute = aiApplyEnabled && APPLICATION_WORKER_ROLES.includes(context!.profile.role);
    const items = canRoute ? result.items.map(item => ({
      ...item, ai_apply_enrolled: isAiApplyEnrolled(item.candidate_id, item.id), ai_apply_manual_handoff_enabled: true,
      ...(process.env.AI_APPLY_PORTAL_ACCESS_V1==="true" && {ai_apply_scoped_routes:true}),
      ...(process.env.AI_APPLY_MANUAL_PACKETS==="true" && jobApplicationRoutesEnabled() && {ai_apply_manual_packet_enabled:true}),
    })) : result.items;
    const visibleItems = aiView && canRoute && items.some(item => "ai_apply" in item && item.ai_apply)
      ? await (await import("@/server/services/aiApplyQueueQuestions")).withQueueQuestions(items,
        hasRole(context!.profile, DESTRUCTIVE_MANAGER_ROLES) ? undefined : context!.profile.user_id)
      : items;
    const aeDetails = aeView
      ? await (await import("@/server/services/museQueueService")).aeRowDetails(result.items.map(item => item.id))
      : null;
    return NextResponse.json({ items: aeDetails ? visibleItems.map(item => ({ ...item, ae: aeDetails.get(item.id) })) : visibleItems, total: result.total, totalProvisional: deferStats && !statsOnly, page, pageSize, stats: result.stats, aiApplyEnabled,
      ...(result.aiApplyCounts && {aiApplyCounts:result.aiApplyCounts}),
      ...(canRoute && result.handoffViewEnabled && {handoffViewEnabled:true}),
      easyApplyTagsEnabled: isEasyApplyTagsEnabled(),
      applicationRoutesEnabled: jobApplicationRoutesEnabled(),
      aiApplyResetBlockedReason: !canRoute ? "permission_denied" : !hasAiApplyEnrollment() ? "pilot_not_configured" : null,
      linkedInBrowserSubmissionEnabled: canRoute && linkedInBrowserEnabled(),
      employerSubmissionOrigins: configuredEmployerPolicies().map(p => p.origin) });
  } catch (error: any) {
    console.error("[application-queue] List failed:", error);
    if (error?.code === "53100") {
      return NextResponse.json(
        { error: "The queue is temporarily under database load. Please retry in a moment." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Could not load the Application Queue. Please retry." }, { status: 500 });
  }
}
