import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import {
  AI_APPLY_AGENT_IDS,
  isAiApplyAgentId,
  setAiApplyAgentSetting,
  type AiApplyAgentMode,
} from "@/server/services/aiApplyAgents/aiApplyAgentSettings";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    const agents = await query(
      `SELECT a.id AS automation_id, a.label, a.description,
              s.mode, s.auto_min_confidence, s.max_calls_per_hour, s.updated_at
         FROM ai_automations a
         LEFT JOIN ai_apply_agent_settings s ON s.automation_id = a.id
        WHERE a.id = ANY($1::text[])
        ORDER BY a.label`,
      [AI_APPLY_AGENT_IDS],
    );
    return NextResponse.json({ agents });
  } catch {
    return NextResponse.json({ error: "AI Apply agent settings are unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { automationId, mode, autoMinConfidence, maxCallsPerHour } = body as Record<string, unknown>;
  if (typeof automationId !== "string" || !isAiApplyAgentId(automationId)) {
    return NextResponse.json({ error: "Unknown AI Apply agent." }, { status: 400 });
  }
  if (!(["off", "shadow", "suggest", "auto"] as unknown[]).includes(mode)) {
    return NextResponse.json({ error: "Invalid mode." }, { status: 400 });
  }
  if (autoMinConfidence !== null && (typeof autoMinConfidence !== "number" || !Number.isFinite(autoMinConfidence) || autoMinConfidence < 0 || autoMinConfidence > 1)) {
    return NextResponse.json({ error: "autoMinConfidence must be between 0 and 1." }, { status: 400 });
  }
  if (maxCallsPerHour !== undefined && (!Number.isSafeInteger(maxCallsPerHour) || (maxCallsPerHour as number) < 1 || (maxCallsPerHour as number) > 1000)) {
    return NextResponse.json({ error: "maxCallsPerHour must be an integer from 1 to 1000." }, { status: 400 });
  }
  try {
    const exists = await queryOne<{ id: string }>("SELECT id FROM ai_automations WHERE id = $1", [automationId]);
    if (!exists) return NextResponse.json({ error: "Agent catalog migration has not been applied." }, { status: 503 });
    const setting = await setAiApplyAgentSetting(
      automationId, mode as AiApplyAgentMode, autoMinConfidence as number | null,
      context!.profile.user_id, maxCallsPerHour as number | undefined,
    );
    await recordAuditEvent({
      actorUserId: context!.profile.user_id,
      actorEmail: context!.profile.email,
      action: "agent_setting_changed",
      automationId,
      metadata: { mode: setting.mode, autoMinConfidence: setting.auto_min_confidence, maxCallsPerHour: setting.max_calls_per_hour },
    });
    return NextResponse.json({ setting });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update setting.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
