import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { parseAccountTicketReview } from "@/lib/employerAccountTicketReview";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import {
  listEmployerAccountTicketReviews, recordEmployerAccountTicketReview,
} from "@/server/services/employerAccountTicketReviewService";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";

export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
    const reviews = await listEmployerAccountTicketReviews(params.id);
    return NextResponse.json({ reviews });
  });
}

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
    let input;
    try { input = parseAccountTicketReview(await readPrepareJson(request)); }
    catch (error) {
      throw new BrowserWorkerQueueError(400, error instanceof Error ? error.message : "Invalid account review.");
    }
    const review = await recordEmployerAccountTicketReview(params.id, context.user.id, input);
    return NextResponse.json({ review }, { status: 201 });
  });
}
