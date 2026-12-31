// GET  ?view=muse|ae&since=<the viewer's midnight> -> tickets, who holds them, and today's numbers
//      &summary=1 leaves out the lab-worker checks, for pages that only show the numbers
// POST { action } -> claim, release, move, ask, answer, send_to_worker, send_eligible

import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { GRUNTER_STAGE, MUSE_NUMBERS, MUSE_STAGE, museNumberFromName } from "@/lib/museQueue";
import {
  answerMuseQuestion, askMuseQuestion, claimMuseTicket, listMuseQueue, moveMuseStage, MuseQueueError, releaseMuseTicket,
} from "@/server/services/museQueueService";
import { HANDOVER_BATCH_LIMIT, sendEligibleToLabWorker, sendToLabWorker } from "@/server/services/museHandoverService";
import { invalidAiApplyQueueFilters, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { listApplicationQueue } from "@/server/repositories/applicationsRepository";
import { refreshAutomationSnapshot } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(error: unknown) {
  if (error instanceof MuseQueueError) return NextResponse.json({ error: error.message }, { status: error.status });
  const message = error instanceof Error ? error.message : String(error);
  console.error("[muse-queue]", message);
  return NextResponse.json({
    error: /muse_(questions|claims)/.test(message)
      ? "The Muse queue's database tables are not installed yet. Run the \"Add Muse Apply Queue\" workflow."
      : "The Muse queue could not complete that. Please try again.",
  }, { status: 500 });
}

/** The Muse-stuck tickets behind one AE Queue tab and its filters. */
async function filteredStuckIds(filters: string, view: string, profile: { user_id: string; email?: string | null; display_name?: string | null; role: string }) {
  const params = new URLSearchParams(filters);
  if (!["ae_open", "ae_attention", "ae_stuck"].includes(view) || invalidAiApplyQueueFilters(params)) {
    throw new MuseQueueError("Check the filters and try again.", 400);
  }
  const parsed = parseAiApplyQueueFilters(params);
  const applicationId = params.get("applicationId");
  if (applicationId && !UUID.test(applicationId)) throw new MuseQueueError("Reload the page and try again.", 400);
  await refreshAutomationSnapshot();
  const found = await listApplicationQueue({
    view, idsOnly: HANDOVER_BATCH_LIMIT, ...(applicationId && { applicationId }),
    aiApplyFilters: { ...parsed, stuck: parsed.stuck || "any" }, candidateId: parsed.candidateId,
    userId: profile.user_id, userEmail: profile.email ?? null, userDisplayName: profile.display_name ?? null, userRole: profile.role,
  });
  return found.ids ?? [];
}

export async function GET(request: NextRequest) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const stage = ["ae", "grunter"].includes(request.nextUrl.searchParams.get("view") ?? "") ? GRUNTER_STAGE : MUSE_STAGE;
  // "Today" is the viewer's day. Ignore anything that is not within the last two days.
  const asked = Date.parse(request.nextUrl.searchParams.get("since") ?? "");
  const since = asked <= Date.now() && asked > Date.now() - 48 * 3600 * 1000 ? new Date(asked) : undefined;
  try {
    return NextResponse.json(await listMuseQueue(stage, context!.profile.display_name ?? "", since,
      { skipBlockers: request.nextUrl.searchParams.get("summary") === "1" }),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const body = await request.json().catch(() => null);
  const actor = { userId: context!.profile.user_id, name: context!.profile.display_name || context!.profile.email || "Staff" };
  const id = (value: unknown) => {
    if (typeof value !== "string" || !UUID.test(value)) throw new MuseQueueError("Reload the page and try again.", 400);
    return value;
  };
  try {
    let result: unknown = { ok: true };
    switch (body?.action) {
      case "claim": {
        const muse = Number(body.muse ?? museNumberFromName(actor.name));
        if (!MUSE_NUMBERS.includes(muse as 1 | 2 | 3)) throw new MuseQueueError("Choose Muse 1, 2 or 3.", 400);
        await claimMuseTicket(id(body.applicationId), muse, actor);
        break;
      }
      case "release":
        await releaseMuseTicket(id(body.applicationId));
        break;
      case "move":
        result = await moveMuseStage(id(body.applicationId), String(body.to), actor, String(body.reason ?? ""));
        break;
      case "ask":
        await askMuseQuestion(id(body.applicationId), String(body.question ?? ""), actor);
        break;
      case "answer":
        await answerMuseQuestion(id(body.questionId), String(body.answer ?? ""), actor);
        break;
      case "send_to_worker": {
        const workerId = body.workerId === undefined ? undefined : id(body.workerId);
        const sent = await sendToLabWorker(id(body.applicationId), actor, undefined, false, workerId);
        if (!sent.sent) throw new MuseQueueError(sent.message);
        result = sent;
        break;
      }
      case "send_eligible": {
        // The page's own filters, so this covers every page of what the AE is looking at.
        const batch = await sendEligibleToLabWorker(await filteredStuckIds(String(body.filters ?? ""), String(body.view ?? ""),
          context!.profile), actor, body.confirm === true);
        // The preview changes nothing, so it is not logged.
        if (body.confirm !== true) return NextResponse.json(batch);
        result = batch;
        break;
      }
      default:
        throw new MuseQueueError("Unknown action.", 400);
    }
    await logActivity({
      userId: actor.userId, actorName: actor.name, type: "update", description: `Muse queue: ${body.action}`,
      entityType: "application", entityId: body.applicationId ?? body.questionId, metadata: { action: body.action },
    }).catch(() => console.warn("[muse-queue] activity log failed"));
    return NextResponse.json(result);
  } catch (error) {
    return failure(error);
  }
}
