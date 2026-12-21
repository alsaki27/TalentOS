import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { explainPreparation } from "@/server/services/aiApplyRoutingService";

export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    return NextResponse.json(await explainPreparation(params.id));
  });
}
