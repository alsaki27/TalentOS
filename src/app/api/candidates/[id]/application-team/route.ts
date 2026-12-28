import { NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { listApplicationTeamOptions, parseApplicationTeam, readCandidateApplicationTeam, saveCandidateApplicationTeam } from "@/server/services/candidateApplicationTeam";
import { deliverAiApplyStaffNotices } from "@/server/services/aiApplyStaffNotifications";
import { assertQueueOperatorOrigin } from "@/app/api/browser-worker/v3/_http";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };
const headers = { "Cache-Control": "no-store, private" };
const error = (message: string, status: number) => NextResponse.json({error:message}, {status,headers});

export async function GET(request: Request, { params }: Params) {
  const options = new URL(request.url).searchParams.get("options") === "1";
  const {response} = await requireCurrentUser(options ? MASTER_DATA_MANAGER_ROLES : undefined);
  if (response) return response;
  if (!isApplicationFactUuid(params.id)) return error("Invalid candidate ID.",400);
  const team = await readCandidateApplicationTeam(params.id);
  if (!team) return error("Candidate not found.",404);
  return NextResponse.json(options ? {...team,options:await listApplicationTeamOptions()} : team,{headers});
}

export async function PUT(request: Request, { params }: Params) {
  const {context,response} = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  try {
    assertQueueOperatorOrigin(request);
  } catch {
    return error("Same-origin staff request required.",403);
  }
  if (!isApplicationFactUuid(params.id)) return error("Invalid candidate ID.",400);
  const team = parseApplicationTeam(await request.json().catch(() => null));
  if (!team) return error("Choose different people for each manager and team assignment.",400);
  const result = await saveCandidateApplicationTeam(params.id,team,context.user.id)
    .catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "42883" &&
          error.message.includes("replace_candidate_application_team")) return "upgrade_required";
      throw error;
    });
  if (result === "upgrade_required") return error("Secondary manager setup is pending. Ask an administrator to apply migration 227.",503);
  if (result === "not_found") return error("Candidate not found.",404);
  if (result === "invalid_members") return error("Select active team members eligible for each assignment.",400);
  if (result === "conflict") return error("Another staff member changed this team. Reload the assignments before saving.",409);
  await deliverAiApplyStaffNotices({candidates:[params.id]});
  return NextResponse.json({saved:true},{headers});
}
