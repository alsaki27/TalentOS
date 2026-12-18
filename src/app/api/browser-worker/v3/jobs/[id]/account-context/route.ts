import { NextResponse } from "next/server";
import { getBrowserWorkerAccountContext } from "@/server/services/browserWorkerAccountContext";
import { queueResponse } from "../../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const portalOrigin = new URL(request.url).searchParams.get("portalOrigin");
    const context = await getBrowserWorkerAccountContext(request, params.id, portalOrigin);
    return NextResponse.json(context, { headers: { "Cache-Control": "no-store, private" } });
  });
}
