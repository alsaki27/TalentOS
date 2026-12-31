// The one rule for who may see a call. Every read path must go through it.
//
// Admins see every call. Everyone else sees a call only when it is a candidate call
// whose match a person has confirmed, and they are a manager (by title) or on that
// candidate's application team (account manager or AE). Internal and unmatched calls
// are admin only.
import { getTeamRoleKey } from "@/lib/auth-edge";
import { candidateTeamEligibleSql } from "@/server/services/candidateApplicationTeam";
import { queryOne } from "@/server/db/neon";

export interface CallViewer {
  userId: string;
  role: string;
  roleVariant?: string | null;
}

export function isCallAdmin(viewer: CallViewer) {
  return getTeamRoleKey(viewer.role, viewer.roleVariant) === "admin";
}

export function seesAllMatchedCalls(viewer: CallViewer) {
  const key = getTeamRoleKey(viewer.role, viewer.roleVariant);
  return key === "admin" || key === "manager" || key === "co_manager";
}

/**
 * SQL condition on call_records (aliased `alias`) limiting rows to what the viewer may see.
 * `nextParam` is the number of the first placeholder this condition may use.
 */
export function visibleCallsSql(viewer: CallViewer, alias: string, nextParam: number): { sql: string; params: string[] } {
  if (isCallAdmin(viewer)) return { sql: "TRUE", params: [] };
  const matched = `${alias}.kind = 'candidate' AND ${alias}.match_state = 'confirmed' AND ${alias}.candidate_id IS NOT NULL`;
  const user = `$${nextParam}::uuid`;
  const own = seesAllMatchedCalls(viewer)
    ? matched
    : `${matched} AND EXISTS (SELECT 1 FROM candidate_application_team cat JOIN profiles cp ON cp.user_id = cat.user_id
      WHERE cat.candidate_id = ${alias}.candidate_id AND cat.user_id = ${user} AND ${candidateTeamEligibleSql("cat", "cp")})`;
  // An admin approved this person's request for this one call.
  const granted = `EXISTS (SELECT 1 FROM call_access_requests car JOIN profiles gp ON gp.user_id = car.user_id
    WHERE car.call_id = ${alias}.id AND car.user_id = ${user} AND car.state = 'approved' AND gp.is_active)`;
  return { sql: `((${own}) OR ${granted})`, params: [viewer.userId] };
}

export async function canViewCall(viewer: CallViewer, callId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(callId)) return false;
  const visible = visibleCallsSql(viewer, "r", 2);
  return Boolean(await queryOne(`SELECT 1 AS ok FROM call_records r WHERE r.id = $1::uuid AND ${visible.sql}`, [callId, ...visible.params]));
}
