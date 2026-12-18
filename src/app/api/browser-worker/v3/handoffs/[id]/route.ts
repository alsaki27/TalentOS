import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { pollBrowserHandoff, workerHandoffAction } from "@/server/services/browserHandoffService";
import { queueResponse } from "../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => NextResponse.json(await pollBrowserHandoff(request, params.id)));
}

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => NextResponse.json(
    await workerHandoffAction(request, params.id, await readPrepareJson(request, 64))));
}
