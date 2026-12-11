import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { listAeAssist } from "@/server/services/browserHandoffService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try {
    const manager = context.profile.role === "admin" || context.profile.role === "manager";
    return NextResponse.json(await listAeAssist(context.user.id, manager),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "AE assist desk is temporarily unavailable" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}
