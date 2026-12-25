import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import { isAiApplyAgentId } from "@/server/services/aiApplyAgents/aiApplyAgentSettings";
import { listPromptVersions, promotePrompt, rollBackPrompt, setChallenger } from "@/server/services/aiApplyAgents/promptVersioning";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json({ agents: await listPromptVersions() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Prompt versions are unavailable." }, { status: 503 });
  }
}

/** Changing which prompt is live or on trial is the owner's call, so admins only. */
export async function POST(request: NextRequest) {
  const { context, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  const body = await request.json().catch(() => null) as { automationId?: unknown; action?: unknown; version?: unknown } | null;
  const { automationId, action, version } = body ?? {};
  if (typeof automationId !== "string" || !isAiApplyAgentId(automationId)) {
    return NextResponse.json({ error: "Unknown AI Apply agent." }, { status: 400 });
  }
  const by = context!.profile.user_id;
  try {
    if (action === "promote") await promotePrompt(automationId, by);
    else if (action === "rollback") await rollBackPrompt(automationId, by);
    else if (action === "set_challenger" && (version === null || typeof version === "string")) await setChallenger(automationId, version, by);
    else return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    await recordAuditEvent({
      actorUserId: by, actorEmail: context!.profile.email, action: "agent_setting_changed", automationId,
      metadata: { prompt: action, ...(typeof version === "string" && { version }) },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to change the prompt version." }, { status: 400 });
  }
}
