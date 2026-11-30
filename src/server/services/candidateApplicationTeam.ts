import { query, queryOne } from "@/server/db/neon";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";

export interface ApplicationTeamMember {
  userId: string;
  name: string;
  assignmentRole: "manager" | "grunter";
  eligible: boolean;
}

// Aliases are internal SQL identifiers supplied by callers, never request parameters.
export function candidateTeamEligibleSql(teamAlias: string, profileAlias: string) {
  return `(${profileAlias}.is_active AND candidate_application_team_eligible(${teamAlias}.assignment_role, ${profileAlias}.role::text, ${profileAlias}.role_variant))`;
}

export async function readCandidateApplicationTeam(candidateId: string) {
  const result = await queryOne<{ members: ApplicationTeamMember[]; version: string }>(`
    SELECT coalesce(jsonb_agg(jsonb_build_object('userId',p.user_id,'name',p.display_name,
        'assignmentRole',t.assignment_role,'eligible',${candidateTeamEligibleSql("t","p")})
        ORDER BY p.display_name,p.user_id) FILTER (WHERE t.user_id IS NOT NULL),'[]') AS members,
      coalesce(string_agg(t.assignment_role || ':' || t.user_id::text, ',' ORDER BY t.assignment_role,t.user_id),'') AS version
    FROM candidates c LEFT JOIN candidate_application_team t ON t.candidate_id=c.id
    LEFT JOIN profiles p ON p.user_id=t.user_id WHERE c.id=$1 GROUP BY c.id`, [candidateId]);
  return result;
}

export async function listApplicationTeamOptions() {
  return query<ApplicationTeamMember>(`
    SELECT p.user_id AS "userId",p.display_name AS name,t.assignment_role AS "assignmentRole",true AS eligible
    FROM profiles p CROSS JOIN (VALUES ('manager'),('grunter')) t(assignment_role)
    WHERE ${candidateTeamEligibleSql("t","p")} ORDER BY p.display_name,p.user_id`);
}

export function parseApplicationTeam(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const {managerId,grunterIds,version} = input as Record<string,unknown>;
  if ((managerId !== null && !isApplicationFactUuid(managerId)) || !Array.isArray(grunterIds) ||
    !grunterIds.every(isApplicationFactUuid) || typeof version !== "string") return null;
  const manager = managerId?.toLowerCase() ?? null;
  const grunters = grunterIds.map(id => id.toLowerCase());
  if ((manager && grunters.includes(manager)) || new Set(grunters).size !== grunters.length) return null;
  return {manager,grunters,version};
}

export async function saveCandidateApplicationTeam(candidateId: string, team: NonNullable<ReturnType<typeof parseApplicationTeam>>, actor: string) {
  type Status = "saved" | "not_found" | "invalid_members" | "conflict";
  const result = await queryOne<{status:Status}>(
    "SELECT replace_candidate_application_team($1::uuid,$2::uuid,$3::uuid[],$4,$5::uuid) AS status",
    [candidateId,team.manager,team.grunters,team.version,actor]);
  if (!result) throw new Error("Candidate assignment update returned no result");
  return result.status;
}
