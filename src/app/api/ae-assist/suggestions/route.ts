import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import { applyAiApplyDestinationSuggestionForViewer, decideAiApplySuggestionForViewer, listAiApplySuggestionDesk } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";
import { retireFlaggedAnswer } from "@/server/services/aiApplyAgents/answerAuditRetire";
import { releasePostingHold } from "@/server/services/aiApplyAgents/postingLiveness";
import { acceptQuestionAlias } from "@/server/services/aiApplyAgents/questionAliases";
import { routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { approveCandidateReplySuggestion, sendCandidateQuestionSuggestion } from "@/server/services/aiApplyAgents/candidateQuestionLoop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export async function GET() {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try {
    const canManage = context!.profile.role === "admin" || context!.profile.role === "manager";
    const suggestions = await listAiApplySuggestionDesk(context!.profile.user_id, canManage);
    return NextResponse.json({ suggestions }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "AI Apply suggestions are temporarily unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.suggestionId !== "string" || !UUID.test(body.suggestionId) ||
      !["accepted", "edited", "rejected"].includes(String(body.decision)) ||
      (body.kind !== undefined && (typeof body.kind !== "string" || body.kind.length > 80))) {
    return NextResponse.json({ error: "Invalid suggestion decision." }, { status: 400 });
  }
  if (body.decision === "edited" && (!isRecord(body.payload) || JSON.stringify(body.payload).length > 8000)) {
    return NextResponse.json({ error: "Edited suggestions must be a bounded JSON object." }, { status: 400 });
  }
  try {
    const canManage = context!.profile.role === "admin" || context!.profile.role === "manager";
    if (body.decision === "accepted" && body.kind === "candidate_fact_request") {
      const sent = await sendCandidateQuestionSuggestion({ suggestionId: body.suggestionId,
        viewerId: context!.profile.user_id,canManage });
      await recordAuditEvent({ actorUserId: context!.profile.user_id,actorEmail: context!.profile.email,
        action: "ai_apply_candidate_question_sent",metadata: { suggestionId: body.suggestionId,duplicate: sent.duplicate } });
      return NextResponse.json({ status: "sent",duplicate: sent.duplicate }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.decision === "accepted" && body.kind === "candidate_email_answer") {
      const approved = await approveCandidateReplySuggestion({ suggestionId: body.suggestionId,
        viewerId: context!.profile.user_id,canManage });
      await recordAuditEvent({ actorUserId: context!.profile.user_id,actorEmail: context!.profile.email,
        action: "ai_apply_candidate_answer_approved",metadata: { suggestionId: body.suggestionId,idempotent: approved.idempotent } });
      return NextResponse.json({ status: "accepted",...approved }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.decision === "accepted" && body.kind === "destination_resolution") {
      const applied = await applyAiApplyDestinationSuggestionForViewer({
        suggestionId: body.suggestionId, viewerId: context!.profile.user_id, canManage,
      });
      if (!applied) return NextResponse.json({ error: "Destination suggestion is no longer available to you." }, { status: 404 });
      let route: { status: string; requestId: string | null; reason: string | null };
      try {
        route = await routeAiApplyTicket(applied.applicationId, context!.profile.user_id,
          `destination:${body.suggestionId}`);
      } catch {
        route = { status: "routing_blocked", requestId: null,
          reason: "The destination was saved, but routing did not complete. Retry from the AI Apply Queue or contact a manager." };
      }
      await recordAuditEvent({ actorUserId: context!.profile.user_id, actorEmail: context!.profile.email,
        action: "ai_apply_destination_accepted", metadata: { suggestionId: body.suggestionId,
          applicationId: applied.applicationId, destinationHost: new URL(applied.destinationUrl).hostname,
          routeStatus: route.status, routeReason: route.reason } });
      return NextResponse.json({ status: "accepted", destinationUrl: applied.destinationUrl, route },
        { headers: { "Cache-Control": "no-store" } });
    }
    if (body.decision === "accepted" && body.kind === "question_alias") {
      if (!await acceptQuestionAlias({ suggestionId: body.suggestionId, viewerId: context!.profile.user_id, canManage }))
        return NextResponse.json({ error: "Suggestion is no longer available to you." }, { status: 404 });
      await recordAuditEvent({ actorUserId: context!.profile.user_id, actorEmail: context!.profile.email,
        action: "ai_apply_question_alias_accepted", metadata: { suggestionId: body.suggestionId } });
      return NextResponse.json({ status: "saved" }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.decision === "accepted" && body.kind === "answer_audit_flag") {
      if (!MASTER_DATA_MANAGER_ROLES.includes(context!.profile.role))
        return NextResponse.json({ error: "A manager retires saved answers. Edit it on the candidate’s profile, or keep it." }, { status: 403 });
      if (!await retireFlaggedAnswer(body.suggestionId, context!.profile.user_id))
        return NextResponse.json({ error: "That answer has changed since it was flagged." }, { status: 409 });
      await recordAuditEvent({ actorUserId: context!.profile.user_id, actorEmail: context!.profile.email,
        action: "ai_apply_flagged_answer_retired", metadata: { suggestionId: body.suggestionId } });
      return NextResponse.json({ status: "accepted" }, { headers: { "Cache-Control": "no-store" } });
    }
    const changed = await decideAiApplySuggestionForViewer({ suggestionId: body.suggestionId,
      viewerId: context!.profile.user_id, canManage,
      decision: body.decision as "accepted" | "edited" | "rejected",
      payload: body.decision === "edited" ? body.payload as Record<string, unknown> : undefined,
    });
    if (!changed) return NextResponse.json({ error: "Suggestion is no longer available to you." }, { status: 404 });
    // The decision is saved. A failed release only delays the ticket's pickup.
    if (body.decision === "rejected") await releasePostingHold(body.suggestionId)
      .catch(() => console.error("[ae-assist] Could not restart pickup after a rejected finding."));
    await recordAuditEvent({ actorUserId: context!.profile.user_id, actorEmail: context!.profile.email,
      action: "ai_apply_suggestion_decided", metadata: { suggestionId: body.suggestionId, decision: body.decision } });
    return NextResponse.json({ status: "saved" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not save the suggestion decision." }, { status: 503 });
  }
}
