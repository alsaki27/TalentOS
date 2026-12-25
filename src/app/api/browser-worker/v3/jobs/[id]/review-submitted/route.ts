import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { reportReviewSubmitted } from "@/server/services/browserWorkerReviewSubmitted";
import { queueResponse } from "../../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => NextResponse.json(
    await reportReviewSubmitted(request, params.id, await readPrepareJson(request)),
  ));
}
