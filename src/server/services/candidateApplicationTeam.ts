import { query, queryOne } from "@/server/db/neon";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";

export interface ApplicationTeamMember {
  userId: string;
  name: string;
  assignmentRole: "manager" | "secondary_manager" | "grunter";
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
  const body = input as Record<string, unknown>;
  // Older clients send only managerId. The five-argument writer protects newer teams.
  const primary = "primaryManagerId" in body ? body.primaryManagerId : body.managerId;
  const secondary = body.secondaryManagerId === undefined ? null : body.secondaryManagerId;
  const { grunterIds, version } = body;
  if ((primary !== null && !isApplicationFactUuid(primary)) ||
      (secondary !== null && !isApplicationFactUuid(secondary)) ||
      !Array.isArray(grunterIds) || !grunterIds.every(isApplicationFactUuid) || typeof version !== "string") return null;
  const manager = primary?.toLowerCase() ?? null;
  const secondaryManager = secondary?.toLowerCase() ?? null;
  const grunters = grunterIds.map(id => id.toLowerCase());
  const people = [manager, secondaryManager, ...grunters].filter(Boolean);
  if (new Set(people).size !== people.length) return null;
  return { manager, ...("secondaryManagerId" in body && { secondaryManager }), grunters, version };
}

export async function saveCandidateApplicationTeam(candidateId: string, team: NonNullable<ReturnType<typeof parseApplicationTeam>>, actor: string) {
  type Status = "saved" | "not_found" | "invalid_members" | "conflict";
  const values = [candidateId, team.manager, team.grunters, team.version, actor];
  // Use the original writer for old clients and primary-only teams during rollout.
  // Its database guard rejects a concurrent edit that added a secondary manager.
  const hasSecondary = team.version.includes("secondary_manager:");
  if (team.secondaryManager === undefined && hasSecondary) return "conflict";
  const result = team.secondaryManager == null && !hasSecondary
    ? await queryOne<{status:Status}>("SELECT replace_candidate_application_team($1::uuid,$2::uuid,$3::uuid[],$4,$5::uuid) AS status", values)
    : await queryOne<{status:Status}>("SELECT replace_candidate_application_team($1::uuid,$2::uuid,$3::uuid[],$4,$5::uuid,$6::uuid) AS status",
      [...values, team.secondaryManager]);
  if (!result) throw new Error("Candidate assignment update returned no result");
  return result.status;
}
