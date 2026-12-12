import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { fetchEmployerRecoverySecret } from "@/server/services/accountRecoveryBroker";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string; recoveryId: string } }) {
  return queueResponse(async () => {
    const result = await fetchEmployerRecoverySecret(request, params.id, params.recoveryId);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}
