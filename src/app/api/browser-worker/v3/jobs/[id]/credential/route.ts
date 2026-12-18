import { NextResponse } from "next/server";
import { getBrowserWorkerCredential, saveBrowserWorkerCredential } from "@/server/services/browserWorkerQueueService";
import { queueResponse } from "../../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const portalOrigin = new URL(request.url).searchParams.get("portalOrigin");
    const result = await getBrowserWorkerCredential(request, params.id, portalOrigin);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > 8192) return NextResponse.json({ error: "Credential payload is too large" }, { status: 413 });
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 8192) return NextResponse.json({ error: "Credential payload is too large" }, { status: 413 });
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: "Invalid credential payload" }, { status: 400 });
    }
    const result = await saveBrowserWorkerCredential(request, params.id, body);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}
