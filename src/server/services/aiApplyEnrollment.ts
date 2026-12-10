import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";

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

export function isAiApplyEnrolled(candidateId: string, applicationId: string): boolean {
  const scope = enrollment();
  if (!uuid.test(candidateId) || !uuid.test(applicationId)) return false;
  return scope === "all" || (scope !== "off" && scope.candidates.includes(candidateId.toLowerCase()) &&
    (scope.applications === null || scope.applications.includes(applicationId.toLowerCase())));
}

export function hasAiApplyEnrollment(): boolean {
  return enrollment() !== "off";
}

// Only the aliases supplied by our queue queries and validated UUIDs from the
// deployment configuration enter the SQL. Ticket and candidate request data
// always comes from the stored row, including during the reservation transaction.
export function aiApplyEnrollmentSql(alias: "a" | "changed" | "q" | "r" | "ai_job"): string {
  const scope = enrollment();
  if (scope === "all") return "TRUE";
  if (scope === "off") return "FALSE";
  const applicationColumn = alias === "a" || alias === "changed" ? "id" : "application_id";
  const list = (items: string[]) => `'{${items.join(",")}}'::uuid[]`;
  return `(${alias}.candidate_id = ANY(${list(scope.candidates)})${scope.applications
    ? ` AND ${alias}.${applicationColumn} = ANY(${list(scope.applications)})` : ""})`;
}
