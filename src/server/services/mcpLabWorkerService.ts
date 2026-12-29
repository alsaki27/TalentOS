/**
 * Lets an AE drive the lab PC worker from chat, through the same services as the AI Apply Queue buttons.
 * The worker fills the form and stops at Review. Nothing here can ask it to submit.
 */
import { GRUNTER_STAGE } from "@/lib/museQueue";
import { DESTRUCTIVE_MANAGER_ROLES } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";
import { resolveKeyActor } from "@/server/services/mcpApplyService";
import { sendToLabWorker as handOver } from "@/server/services/museHandoverService";

const UNTIED_KEY = "This key is not tied to an application engineer. A manager must create a key named with the AE's TalentOS email.";

async function requireActor(keyName: string) {
  const actor = await resolveKeyActor(keyName);
  if (!actor) throw new Error(UNTIED_KEY);
  return actor;
}

/** The answer rule of the queue page: a manager, or the AE the ticket is assigned to. */
async function answerAccess(applicationId: string, userId: string) {
  const row = await queryOne<{ role: string; assigned_to_user_id: string | null }>(
    "SELECT p.role, a.assigned_to_user_id FROM applications a JOIN profiles p ON p.user_id = $2 WHERE a.id = $1",
    [applicationId, userId],
  );
  if (!row) throw new Error("Application not found");
  const manager = (DESTRUCTIVE_MANAGER_ROLES as string[]).includes(row.role);
  return { manager, allowed: manager || row.assigned_to_user_id === userId };
}

export async function sendToLabWorker(input: { application_id?: unknown }, keyName: string) {
  const actor = await requireActor(keyName);
  const applicationId = String(input.application_id ?? "");
  const ticket = await queryOne<{ stage: string | null }>(
    "SELECT COALESCE(application_stage, ae_stage) AS stage FROM applications WHERE id = $1", [applicationId]);
  if (!ticket) throw new Error("Application not found");
  // A ticket Muse passed on takes the AE Queue button's path: it moves back to Ready for AE and gets one try.
  if (ticket.stage === GRUNTER_STAGE) {
    const result = await handOver(applicationId, actor);
    return { status: result.sent ? "waiting_for_worker" : "refused", reason: result.reason, message: result.message };
  }
  // The same call as the queue's individual hand-off: preparation only, never a LinkedIn submit request.
  return routeAiApplyTicket(applicationId, actor.userId, `chat-${crypto.randomUUID()}`,
    null, false, false, undefined, undefined, "ae", undefined, { manualSelection: true });
}

export async function getLabWorkerStatus(input: { application_id?: unknown }, keyName: string) {
  const applicationId = String(input.application_id ?? "");
  const run = await queryOne<{ status: string; reason: string | null; worker: string | null; queued_at: string; finished_at: string | null }>(
    `SELECT q.status, q.result->>'reason' AS reason, w.label AS worker, q.created_at AS queued_at, q.completed_at AS finished_at
       FROM browser_worker_queue_jobs q LEFT JOIN browser_worker_queue_workers w ON w.id = q.worker_id
      WHERE q.application_id = $1 AND q.queue_lane = 'ai_apply' ORDER BY q.created_at DESC, q.id DESC LIMIT 1`,
    [applicationId],
  );
  const actor = await resolveKeyActor(keyName);
  const access = actor ? await answerAccess(applicationId, actor.userId) : null;
  if (!access?.allowed) return { run, questions: null,
    note: actor ? "Only the assigned AE or a manager can see and answer the worker's questions." : UNTIED_KEY };
  const open = await getAiTicketQuestions(applicationId, access.manager ? undefined : actor!.userId);
  return { run, questions: open.questions, run_id: "runId" in open ? open.runId : null,
    choices: "missingQuestionChoices" in open ? open.missingQuestionChoices : [] };
}

export async function answerLabWorkerQuestion(
  input: { application_id?: unknown; run_id?: unknown; question?: unknown; answer?: unknown; value_type?: unknown }, keyName: string,
) {
  const actor = await requireActor(keyName);
  const applicationId = String(input.application_id ?? "");
  const access = await answerAccess(applicationId, actor.userId);
  if (!access.allowed) throw new Error("Only the assigned application engineer or a manager can answer this ticket.");
  return approveAiTicketAnswer(applicationId, actor.userId, {
    question: input.question, answer: input.answer, valueType: input.value_type ?? "text", runId: input.run_id, applyGlobally: false,
  }, undefined, undefined, !access.manager);
}
