// GET  ?view=muse|grunter -> tickets and candidate-to-Muse choices
// POST { action } -> assign, send_candidate, move, ask, answer

import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { GRUNTER_STAGE, MUSE_NUMBERS, MUSE_STAGE } from "@/lib/museQueue";
import {
  answerMuseQuestion, askMuseQuestion, assignMuse, listMuseQueue, moveMuseStage, MuseQueueError, sendCandidateToMuse,
} from "@/server/services/museQueueService";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(error: unknown) {
  if (error instanceof MuseQueueError) return NextResponse.json({ error: error.message }, { status: error.status });
  const message = error instanceof Error ? error.message : String(error);
  console.error("[muse-queue]", message);
  return NextResponse.json({
    error: /muse_(questions|candidate_assignments)/.test(message)
      ? "The Muse queue's database tables are not installed yet. Run the \"Add Muse Apply Queue\" workflow."
      : "The Muse queue could not complete that. Please try again.",
  }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const stage = request.nextUrl.searchParams.get("view") === "grunter" ? GRUNTER_STAGE : MUSE_STAGE;
  try {
    return NextResponse.json(await listMuseQueue(stage, context!.profile.display_name ?? ""),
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
      case "assign": {
        const muse = body.muse === null ? null : Number(body.muse);
        if (muse !== null && !MUSE_NUMBERS.includes(muse as 1 | 2 | 3)) throw new MuseQueueError("Choose Muse 1, 2 or 3.", 400);
        await assignMuse(id(body.candidateId), muse, actor);
        break;
      }
      case "send_candidate":
        result = await sendCandidateToMuse(id(body.candidateId), actor);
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
      default:
        throw new MuseQueueError("Unknown action.", 400);
    }
    await logActivity({
      userId: actor.userId, actorName: actor.name, type: "update", description: `Muse queue: ${body.action}`,
      entityType: "application", entityId: body.applicationId ?? body.candidateId ?? body.questionId, metadata: { action: body.action },
    }).catch(() => console.warn("[muse-queue] activity log failed"));
    return NextResponse.json(result);
  } catch (error) {
    return failure(error);
  }
}
