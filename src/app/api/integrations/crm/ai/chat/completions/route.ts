import { NextRequest, NextResponse } from "next/server";
import { forwardCrmChat, parseCrmChatRequest } from "@/server/services/crmAiGateway";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

function authorized(req: NextRequest) {
  const secret = process.env.CRM_INTEGRATION_SECRET;
  if (!secret) return false;
  const presented =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    req.headers.get("x-crm-integration-secret")?.trim();
  return Boolean(presented && presented === secret);
}

// OpenAI-style chat completions for the CRM, answered by TalentOS's OpenCode accounts.
export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: { message: "Unauthorized CRM integration request." } }, { status: 401 });
  }
  const request = parseCrmChatRequest(await req.json().catch(() => null));
  if (!request) {
    return NextResponse.json({ error: { message: "Send a model and at least one message." } }, { status: 400 });
  }
  const session = req.headers.get("x-opencode-session") ?? "";
  return forwardCrmChat(request, /^[\w-]{1,80}$/.test(session) ? session : "skarion-crm-default");
}
