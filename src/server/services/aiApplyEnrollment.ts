import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { dbPilotCandidateIdsCached, dbPilotEnrollmentActiveCached } from "./automationControls";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Enrollment = "off" | "all" | { candidates: string[]; applications: string[] | null };

function ids(raw: string | undefined): string[] | null {
  if (!raw || raw.length > 4000) return null;
  const result = raw.split(",").map(item => item.trim().toLowerCase());
  return result.every(item => uuid.test(item)) ? [...new Set(result)] : null;
}

function enrollment(): Enrollment {
  if (!isAiApplyQueueEnabled()) return "off";
  if (process.env.AI_APPLY_ROLLOUT === "all") return "all";
  if (process.env.AI_APPLY_ROLLOUT !== "pilot") return "off";
  const candidates = ids(process.env.AI_APPLY_PILOT_CANDIDATE_IDS);
  const configuredTickets = process.env.AI_APPLY_PILOT_APPLICATION_IDS;
  const applications = ids(configuredTickets);
  // An explicitly empty or malformed ticket list must never widen a limited pilot.
  if (!candidates || (configuredTickets !== undefined && !applications)) return "off";
  return { candidates, applications };
}

// The automation control ai_apply_db_pilot_enrollment ADDS the active
// ai_apply_pilot_candidates rows to the environment pilot. It never replaces or
// narrows the environment rule, and it is only ever effective in pilot rollout
// mode with the queue on. Read from the cached control snapshot, so these
// synchronous helpers stay env-only until callers have awaited
// refreshAutomationSnapshot() (or the background refresh has completed).
function dbPilotIds(): string[] {
  if (!isAiApplyQueueEnabled() || process.env.AI_APPLY_ROLLOUT !== "pilot") return [];
  return dbPilotCandidateIdsCached() ?? [];
}

export function isAiApplyEnrolled(candidateId: string, applicationId: string): boolean {
  const scope = enrollment();
  if (!uuid.test(candidateId) || !uuid.test(applicationId)) return false;
  if (scope === "all" || (scope !== "off" && scope.candidates.includes(candidateId.toLowerCase()) &&
    (scope.applications === null || scope.applications.includes(applicationId.toLowerCase())))) return true;
  return dbPilotIds().includes(candidateId.toLowerCase());
}

export function hasAiApplyEnrollment(): boolean {
  return enrollment() !== "off" || (isAiApplyQueueEnabled() && process.env.AI_APPLY_ROLLOUT === "pilot" && dbPilotEnrollmentActiveCached());
}

function envEnrollmentSql(alias: "a" | "changed" | "q" | "r" | "ai_job"): string {
  const scope = enrollment();
  if (scope === "all") return "TRUE";
  if (scope === "off") return "FALSE";
  const applicationColumn = alias === "a" || alias === "changed" ? "id" : "application_id";
  const list = (items: string[]) => `'{${items.join(",")}}'::uuid[]`;
  return `(${alias}.candidate_id = ANY(${list(scope.candidates)})${scope.applications
    ? ` AND ${alias}.${applicationColumn} = ANY(${list(scope.applications)})` : ""})`;
}

// Only the aliases supplied by our queue queries and validated UUIDs from the
// deployment configuration enter the SQL. Ticket and candidate request data
// always comes from the stored row, including during the reservation transaction.
// When the DB pilot control is effective, active pilot candidates are OR-ed in
// through a subquery so additions apply without a redeploy.
// Paused DB scope is reserved for an authenticated result on an existing lease.
export function aiApplyEnrollmentSql(alias: "a" | "changed" | "q" | "r" | "ai_job", allowPausedDbPilot = false): string {
  const env = envEnrollmentSql(alias);
  if (env === "TRUE" || !isAiApplyQueueEnabled() || process.env.AI_APPLY_ROLLOUT !== "pilot" || !dbPilotEnrollmentActiveCached(allowPausedDbPilot)) return env;
  const db = `${alias}.candidate_id IN (SELECT candidate_id FROM ai_apply_pilot_candidates WHERE active)`;
  return env === "FALSE" ? `(${db})` : `(${env} OR ${db})`;
}

// A staff member may explicitly select one ready ticket outside the automatic
// pilot. Only rows written by that authenticated handoff carry this marker.
// Keep this separate from aiApplyEnrollmentSql: submission authorization must
// continue to require the normal rollout enrollment.
export function aiApplyQueueEnrollmentSql(alias: "q" | "r" | "ai_job", allowPausedDbPilot = false): string {
  if (!isAiApplyQueueEnabled()) return "FALSE";
  return `(${aiApplyEnrollmentSql(alias, allowPausedDbPilot)} OR ${alias}.idempotency_key LIKE 'ai:manual:%')`;
}
