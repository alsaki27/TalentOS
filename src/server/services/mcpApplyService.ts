/**
 * The AE's apply work over the MCP connector: list reviewed tickets and record a submitted one.
 * Marking applied follows the same rules and writes as the Application Queue's own button.
 */
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { applicationAutomation } from "@/lib/applicationAutomation";
import { APPLICATION_WORKER_ROLES } from "@/lib/auth";
import { AE_QUEUE_FILTER, AE_QUEUE_LABEL, AE_QUEUE_STAGES, aeQueueTags, GRUNTER_STAGE, isAeQueueStage, MUSE_STAGE } from "@/lib/museQueue";
import { execute, query, queryOne } from "@/server/db/neon";
import { APPROVED_RESUME_PDF_JOIN, updateApplication } from "@/server/repositories/applicationsRepository";
import { labWorkerWaitingSql, museStuckReasonSql, museStuckSql } from "@/server/repositories/museStuckSql";
import { manualApplyBlockedFor, museMoveBlockedSql, unconfirmedSubmissionSql } from "@/server/repositories/aiApplyQueueProjection";
import { buildAppliedApplicationUpdates } from "@/server/services/applicationAppliedStage";
import { getApprovedApplicationAnswers } from "@/server/services/candidateApplicationFactsService";
import { recordExtensionActivity } from "@/server/services/extensionActivityService";
import { HANDOVER_BLOCKERS } from "@/lib/museHandover";
import { handoverBlockers } from "@/server/services/museHandoverService";
import { listVeryLargeCompanies } from "@/server/services/veryLargeCompanyService";
import { isOnCompanyList, STARTING_VERY_LARGE_COMPANIES } from "@/lib/veryLargeCompanies";
import { linkedInEasyApply } from "@/server/services/museQueueService";
import { sameOpeningSql } from "@/server/services/ticketGate";

const BASE_URL = "https://talent.skarion.com";
const STAGE = "COALESCE(a.application_stage, a.ae_stage)";
/** The stages the AE queue applies from: reviewed tickets, and tickets Muse could not finish. */
const APPLY_FROM = ["ready_for_application", GRUNTER_STAGE];
const OPEN = `a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.status NOT IN ('applied','rejected','withdrawn','closed') AND a.source_type IS DISTINCT FROM 'custom_interview'`;

export interface AeActor { userId: string; name: string }

/**
 * The AE a connector key belongs to. A manager names the key with that person's TalentOS email,
 * so every application recorded through chat carries a real name.
 */
export async function resolveKeyActor(keyName: string): Promise<AeActor | null> {
  const profile = await queryOne<{ user_id: string; display_name: string | null; email: string; role: string }>(
    "SELECT user_id, display_name, email, role FROM profiles WHERE lower(email) = lower($1) AND is_active = true",
    [keyName.trim()],
  );
  if (!profile || !(APPLICATION_WORKER_ROLES as string[]).includes(profile.role)) return null;
  return { userId: profile.user_id, name: profile.display_name || profile.email };
}

// Keep legacy key-based tools separate from the OAuth resource. Apply the
// same active operator and assignment rules even when called outside the skill.
const visible = `EXISTS (SELECT 1 FROM profiles staff WHERE staff.user_id=$1 AND staff.is_active
  AND staff.role IN ('application_engineer','manager','admin') AND (staff.user_id=a.assigned_to_user_id
  OR (staff.role IN ('manager','admin') AND COALESCE(to_jsonb(staff)->>'role_variant','') NOT IN
  ('application_engineer_reviewer','application_engineer_grunter'))))`;

export async function requireTicketActor(keyName:string, applicationId:unknown) {
  const actor=await resolveKeyActor(keyName);
  if (!actor) throw new Error("This key is not tied to an application engineer.");
  if (!await queryOne(`SELECT 1 FROM applications a WHERE a.id=$2 AND ${visible}`,[actor.userId,String(applicationId ?? "")]))
    throw new Error("Only the assigned application engineer or a manager can access this ticket.");
  return actor;
}

export async function getApplyQueue(input: { candidate?: unknown; limit?: unknown }, keyName:string) {
  const actor=await resolveKeyActor(keyName);
  if (!actor) throw new Error("This key is not tied to an application engineer.");
  const limit = Math.min(50, Math.max(1, Math.trunc(Number(input.limit)) || 10));
  const candidate = String(input.candidate ?? "").trim();
  // Same hold rule as marking applied: Muse's stuck tickets are held only while a worker or a submission is open.
  const held = isAiApplyQueueEnabled()
    ? `AND NOT (CASE WHEN ${STAGE} = '${GRUNTER_STAGE}' THEN (${museMoveBlockedSql("a")}) ELSE (${manualApplyBlockedFor("a", true)}) END) AND NOT ${unconfirmedSubmissionSql("a")}`
    : "";
  const rows = await query<{
    application_id: string; ticket_number: number | null; candidate_name: string; job_title: string | null;
    company: string | null; apply_url: string | null; resume_export_id: string | null; stage: string;
    review_status: string | null; linkedin_easy_apply: boolean; possible_duplicate: boolean; muse_stuck_reason: string | null; muse_stuck: boolean; waiting_for_worker: boolean;
  }>(
    `SELECT a.id AS application_id, a.app_number AS ticket_number, c.name AS candidate_name,
        j.title AS job_title, j.company, COALESCE(j.apply_url, j.source_url) AS apply_url,
        approved_pdf.id::text AS resume_export_id, ${STAGE} AS stage, a.review_status,
        ${linkedInEasyApply()} AS linkedin_easy_apply,
        EXISTS (SELECT 1 FROM applications o LEFT JOIN jobs oj ON oj.id = o.job_id
          WHERE o.candidate_id = a.candidate_id AND o.id <> a.id AND o.applied_at IS NOT NULL
            AND (o.job_id = a.job_id OR ${sameOpeningSql("oj", "j")})) AS possible_duplicate,
        ${museStuckReasonSql("a")} AS muse_stuck_reason, ${museStuckSql("a")} AS muse_stuck,
        ${isAiApplyQueueEnabled() ? labWorkerWaitingSql("a") : "FALSE"} AS waiting_for_worker
      FROM applications a
      JOIN candidates c ON c.id = a.candidate_id
      LEFT JOIN jobs j ON j.id = a.job_id
      LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
      ${APPROVED_RESUME_PDF_JOIN}
     WHERE ${visible} AND ${STAGE} = ANY($2::text[]) AND ${OPEN} ${held}
       AND c.status = 'active' AND c.pipeline_stage IS DISTINCT FROM 'dropped' AND c.pipeline_stage IS DISTINCT FROM 'paused'
       AND COALESCE(a.review_status, '') NOT IN ('pending', 'changes_requested')
       AND ($3 = '' OR c.name ILIKE '%' || $3 || '%' OR a.candidate_id::text = $3)
     ORDER BY a.application_stage_changed_at DESC NULLS LAST, a.app_number DESC NULLS LAST
     LIMIT $4`,
    [actor.userId, APPLY_FROM, candidate, limit],
  );
  const big = await listVeryLargeCompanies().catch(() => STARTING_VERY_LARGE_COMPANIES);
  // Why the lab worker would refuse each ticket Muse passed on. Other tickets are checked when they are sent.
  const blockers = await handoverBlockers(rows.filter(row => row.stage === GRUNTER_STAGE).map(row => row.application_id))
    .catch(error => { console.error("[mcp] Could not check the lab worker", error); return new Map() as Awaited<ReturnType<typeof handoverBlockers>>; });
  const labCheck = (id: string) => {
    if (!blockers.has(id)) return "Preview in TalentOS.";
    const blocker = blockers.get(id);
    return blocker ? HANDOVER_BLOCKERS[blocker] : "Staff review in TalentOS.";
  };
  return rows.map(({ resume_export_id, muse_stuck, waiting_for_worker, ...row }) => ({
    ...row,
    stage: AE_QUEUE_LABEL,
    tags: aeQueueTags({ museStuck: muse_stuck, waitingForWorker: waiting_for_worker, easyApply: row.linkedin_easy_apply }),
    very_large_company: isOnCompanyList(row.company, big),
    lab_worker: labCheck(row.application_id),
    approved_resume_url: resume_export_id
      ? `${BASE_URL}/api/applications/${row.application_id}/resume-exports/${resume_export_id}/download`
      : null,
  }));
}

export async function markApplied(input: { application_id?: unknown; confirmation?: unknown }, keyName: string) {
  const applicationId = String(input.application_id ?? "");
  const confirmation = String(input.confirmation ?? "").trim().slice(0, 1000);
  if (!confirmation) throw new Error("Say what the employer site showed after you submitted.");
  const actor = await requireTicketActor(keyName,applicationId);

  const current = await queryOne<{
    id: string; candidate_id: string; job_id: string | null; status: string | null; stage: string | null;
    ae_stage: string | null; application_stage: string | null; review_status: string | null;
    applied_at: string | null; completed_at: string | null; ae_applied_at: string | null; export_id: string | null;
  }>(
    `SELECT a.id, a.candidate_id, a.job_id, a.status, ${STAGE} AS stage, a.ae_stage, a.application_stage, a.review_status,
        a.applied_at, a.completed_at, a.ae_applied_at, approved_pdf.id::text AS export_id
      FROM applications a
      LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
      ${APPROVED_RESUME_PDF_JOIN}
     WHERE a.id = $1`,
    [applicationId],
  );
  if (!current) throw new Error("Application not found");
  if (current.applied_at || current.ae_applied_at) return { idempotent: true, application_id: applicationId, stage: current.stage };
  if (!current.stage || !APPLY_FROM.includes(current.stage)) {
    throw new Error(`This ticket is at "${current.stage}". Only reviewed tickets on the AE queue can be marked applied.`);
  }
  if (current.review_status === "pending" || current.review_status === "changes_requested") {
    throw new Error("Manager review must be approved before marking this application applied.");
  }
  if (!current.export_id) throw new Error("This ticket has no approved résumé PDF. Approve the résumé in TalentOS first.");

  const now = new Date().toISOString();
  const updates = buildAppliedApplicationUpdates(current as Parameters<typeof buildAppliedApplicationUpdates>[0], actor, now);
  const automated = applicationAutomation({
    status: "applied", explicitFollowUp: false, explicitNextAction: false, explicitAssignmentDue: false,
  });
  await updateApplication(applicationId, { ...automated, ...updates }, { stage: current.stage, reviewStatus: current.review_status });

  await execute(
    "INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_user_id, changed_by_name, reason, source) VALUES ($1, $2, 'applied', $3, $4, $5, 'mcp')",
    [applicationId, current.stage, actor.userId, actor.name, confirmation],
  );
  await execute(
    "INSERT INTO application_events (application_id, from_status, to_status, note) VALUES ($1, $2, 'applied', $3)",
    [applicationId, current.status, confirmation],
  );
  // Team reports count this event. A failure here must not undo a recorded application.
  try {
    await recordExtensionActivity({
      actorUserId: actor.userId,
      eventType: "application_applied",
      applicationId,
      jobId: current.job_id,
      candidateId: current.candidate_id,
      metadata: { fromStage: current.stage, toStage: "applied", via: "mcp" },
    });
  } catch (error) {
    console.error("[mcp] Could not record team application action", error);
  }
  return { idempotent: false, application_id: applicationId, stage: "applied", applied_by: actor.name };
}

/** Tickets in the Muse Apply Queue change only from that queue, so chat never writes to them. */
export function assertNotWithMuse(stage: string | null | undefined) {
  if (stage === MUSE_STAGE) {
    throw new Error("This ticket is in the Muse Apply Queue. Move it to the AE queue in TalentOS first.");
  }
}

async function ticketOwner(applicationId: unknown) {
  const ticket = await queryOne<{ id: string; candidate_id: string; job_id: string | null; stage: string | null }>(
    "SELECT id, candidate_id, job_id, COALESCE(application_stage, ae_stage) AS stage FROM applications WHERE id = $1",
    [String(applicationId ?? "")],
  );
  if (!ticket) throw new Error("Application not found");
  return ticket;
}

/** What may be typed into this ticket's form: staff-approved answers, and replies already given on the ticket. */
export async function getTicketAnswers(input: { application_id?: unknown }, keyName:string) {
  await requireTicketActor(keyName,input.application_id);
  const ticket = await ticketOwner(input.application_id);
  if (!ticket.job_id) throw new Error("This ticket has no job.");
  const [approved, asked] = await Promise.all([
    getApprovedApplicationAnswers(ticket.candidate_id, ticket.job_id),
    query<{ question: string; answer: string | null; answered_by_name: string | null }>(
      "SELECT question, answer, answered_by_name FROM muse_questions WHERE application_id = $1 ORDER BY asked_at",
      [ticket.id],
    ),
  ]);
  return { approved_answers: approved.answers, do_not_answer: approved.blocked, ticket_questions: asked };
}

/** Keeps the AE's reply on the ticket. It is not an approved answer for other applications. */
export async function recordTicketAnswer(
  input: { application_id?: unknown; question?: unknown; answer?: unknown }, keyName: string,
) {
  const question = String(input.question ?? "").trim();
  const answer = String(input.answer ?? "").trim();
  if (!question || question.length > 2000) throw new Error("Give the exact question from the form (up to 2,000 characters).");
  if (!answer || answer.length > 4000) throw new Error("Give the person's answer (up to 4,000 characters).");
  const actor = await requireTicketActor(keyName,input.application_id);
  const ticket = await ticketOwner(input.application_id);
  assertNotWithMuse(ticket.stage);
  await execute(
    `INSERT INTO muse_questions (application_id, question, asked_by, answer, answered_by, answered_by_name, answered_at)
     VALUES ($1, $2, $3, $4, $3, $5, now())`,
    [ticket.id, question, actor.userId, answer, actor.name],
  );
  return { application_id: ticket.id, saved: true, answered_by: actor.name };
}

/**
 * list_applications, with the two AE Queue stages under their one name. Asking for any of the three
 * names returns the whole queue, so a count can never cover only half of it.
 */
export async function listApplications(input: { candidate_id?: unknown; application_stage?: unknown; limit?: unknown }) {
  const asked = String(input.application_stage ?? "");
  const wholeQueue = asked === AE_QUEUE_LABEL || asked === AE_QUEUE_FILTER || isAeQueueStage(asked);
  const limit = Math.min(200, Math.max(1, Number(input.limit ?? 50)));
  const rows = await query<{ application_stage: string | null; muse_stuck: boolean } & Record<string, unknown>>(
    `SELECT a.id,a.candidate_id,a.job_id,a.base_resume_id,a.application_stage,a.resume_generation_status,a.applied_at,a.assigned_to,a.created_at,j.title,j.company,j.posted_at,
        ${museStuckSql("a")} AS muse_stuck
      FROM applications a LEFT JOIN jobs j ON j.id=a.job_id
     WHERE ($1='' OR a.candidate_id=$1::uuid) AND ($2::text[] IS NULL OR a.application_stage = ANY($2::text[]))
     ORDER BY a.created_at DESC LIMIT $3`,
    [String(input.candidate_id ?? ""), wholeQueue ? [...AE_QUEUE_STAGES] : asked ? [asked] : null, limit],
  );
  return rows.map(({ muse_stuck, ...row }) => isAeQueueStage(row.application_stage)
    ? { ...row, application_stage: AE_QUEUE_LABEL, tags: aeQueueTags({ museStuck: muse_stuck }) }
    : row);
}
