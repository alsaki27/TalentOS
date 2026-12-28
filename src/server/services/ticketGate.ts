// The ticket gate: a second ticket for an opening the candidate already has one for, or a ticket at a
// very large company, needs the signed-in person to type their own name. A second ticket for the very
// same job record stays impossible (unique index).

import { execute, query, queryOne } from "@/server/db/neon";
import { isVeryLargeCompany } from "@/server/services/veryLargeCompanyService";
import { TICKET_WARNING_CODE, describeDuplicate, describeLargeCompany, signatureMatches, type DuplicateTicket } from "@/lib/ticketWarning";

/** A posting's text without spacing or case, so two copies of one posting compare as equal. Empty when unknown. */
const postingText = (job: string) => `translate(lower(COALESCE(${job}.description_text, '')), ' ' || chr(9) || chr(10) || chr(13), '')`;

/**
 * Two job records are one opening when title and company match and the postings read the same.
 * The same title at the same company is a different opening when the two postings read differently.
 */
export const sameOpeningSql = (a: string, b: string) => `(lower(btrim(${a}.company)) = lower(btrim(${b}.company))
  AND lower(btrim(${a}.title)) = lower(btrim(${b}.title))
  AND (${postingText(a)} = ${postingText(b)} OR ${postingText(a)} = '' OR ${postingText(b)} = ''))`;

export async function findDuplicateTickets(candidateIds: string[], jobId: string): Promise<DuplicateTicket[]> {
  if (!candidateIds.length || !jobId) return [];
  const rows = await query<DuplicateTicket>(
    `SELECT o.candidate_id AS "candidateId", c.name AS "candidateName", o.id AS "applicationId",
       o.app_number AS "appNumber", oj.title, oj.company, COALESCE(o.application_stage, o.ae_stage, o.status) AS stage
     FROM jobs j
     JOIN applications o ON o.candidate_id = ANY($1::uuid[]) AND o.job_id <> j.id
     JOIN jobs oj ON oj.id = o.job_id AND ${sameOpeningSql("oj", "j")}
     LEFT JOIN candidates c ON c.id = o.candidate_id
     WHERE j.id = $2
     ORDER BY o.app_number`,
    [candidateIds, jobId],
  );
  return rows ?? [];
}

export type TicketWarnings = { duplicates: DuplicateTicket[]; largeCompany: string | null };

export class TicketWarningError extends Error {
  readonly code = TICKET_WARNING_CODE;
  constructor(readonly warnings: TicketWarnings, readonly signer: string | null) {
    const reasons = [
      ...(warnings.largeCompany ? [describeLargeCompany(warnings.largeCompany)] : []),
      ...warnings.duplicates.map((d) => `Possible duplicate: ${describeDuplicate(d)}`),
    ];
    super(`${reasons.join(". ")}. ${signer
      ? `To add it anyway, type your name (${signer}) as your signature.`
      : "A person has to add it in TalentOS and sign for it."}`);
  }

  /** The body every route answers with (HTTP 409), which the screens turn into the signature box. */
  body() {
    return { error: this.message, code: this.code, ...this.warnings, signer: this.signer };
  }
}

export const ticketSigner = (profile: { display_name?: string | null; email?: string | null }) =>
  profile.display_name?.trim() || profile.email || "";

export async function findTicketWarnings(candidateIds: string[], jobId: string | null | undefined): Promise<TicketWarnings> {
  if (!jobId) return { duplicates: [], largeCompany: null };
  const job = await queryOne<{ company: string | null }>("SELECT company FROM jobs WHERE id = $1", [jobId]);
  return {
    duplicates: await findDuplicateTickets(candidateIds, jobId),
    largeCompany: await isVeryLargeCompany(job?.company) ? job!.company : null,
  };
}

/**
 * Throws TicketWarningError unless there is nothing to warn about or the signature is the signer's name.
 * A null signer is an automated caller, which can never override. Returns the signed-for warnings.
 */
export async function assertTicketAllowed(input: {
  candidateIds: string[];
  jobId: string | null | undefined;
  signer: string | null;
  signature?: unknown;
}): Promise<TicketWarnings> {
  const warnings = await findTicketWarnings(input.candidateIds, input.jobId);
  if ((warnings.duplicates.length || warnings.largeCompany)
    && !(input.signer && signatureMatches(input.signature, input.signer))) {
    throw new TicketWarningError(warnings, input.signer);
  }
  return warnings;
}

/** Saves who signed, when, and for what. Call after the ticket (or review item) is created. */
export async function recordTicketOverride(input: {
  warnings: TicketWarnings;
  candidateId: string;
  jobId: string;
  applicationId?: string | null;
  actor: { userId: string; email?: string | null };
  signature: string;
  via: string;
}) {
  const duplicates = input.warnings.duplicates.filter((d) => d.candidateId === input.candidateId);
  const largeCompany = input.warnings.largeCompany;
  if (!duplicates.length && !largeCompany) return;
  await execute(
    `INSERT INTO audit_logs (actor_user_id, actor_email, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, 'application.warning_override', $3, $4, $5)`,
    [input.actor.userId, input.actor.email ?? null,
      input.applicationId ? "application" : "job", input.applicationId ?? input.jobId,
      JSON.stringify({ signature: input.signature.trim(), signed_at: new Date().toISOString(), via: input.via,
        candidate_id: input.candidateId, job_id: input.jobId, very_large_company: largeCompany, duplicates })],
  );
  if (input.applicationId) {
    const reasons = [
      ...(largeCompany ? [`very large company ${largeCompany}`] : []),
      ...(duplicates.length ? [`possible duplicate of ${duplicates.map((d) => d.appNumber ? `#${d.appNumber}` : d.applicationId).join(", ")}`] : []),
    ];
    await execute(
      "INSERT INTO application_events (application_id, from_status, to_status, note) VALUES ($1, NULL, 'warning_override', $2)",
      [input.applicationId, `Added despite a warning (${reasons.join("; ")}). Signed: ${input.signature.trim()}`],
    );
  }
}
