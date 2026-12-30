import { DESTRUCTIVE_MANAGER_ROLES } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { deskDetail } from "./applyDesk";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";
import { requireTicketActor } from "./mcpApplyService";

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
  const id = String(input.application_id ?? "");
  const actor = await requireTicketActor(keyName,id);
  // A legacy key is never sufficient to enqueue or select the manual bypass.
  const preview = await deskDetail(actor.userId,id);
  if (!preview.can_prepare) return {status:"refused",reason:preview.decision};
  const origin = process.env.APPLY_DESK_ORIGIN || "https://talent.skarion.com";
  return {status:"confirmation_required",review_url:
    origin+"/ai-apply-queue/desk?applicationId="+id+"&revision="+preview.revision};
}

export async function getLabWorkerStatus(input: { application_id?: unknown }, keyName: string) {
  const applicationId = String(input.application_id ?? "");
  const actor=await requireTicketActor(keyName,applicationId);
  const run = await queryOne<{ status: string; reason: string | null; worker: string | null; queued_at: string; finished_at: string | null }>(
    `SELECT q.status, q.result->>'reason' AS reason, w.label AS worker, q.created_at AS queued_at, q.completed_at AS finished_at
       FROM browser_worker_queue_jobs q LEFT JOIN browser_worker_queue_workers w ON w.id = q.worker_id
      WHERE q.application_id = $1 AND q.queue_lane = 'ai_apply' ORDER BY q.created_at DESC, q.id DESC LIMIT 1`,
    [applicationId],
  );
  const access = await answerAccess(applicationId, actor.userId);
  if (!access.allowed) throw new Error("Ticket unavailable.");
  const open = await getAiTicketQuestions(applicationId, access.manager ? undefined : actor.userId);
  return { run, questions: open.questions, run_id: "runId" in open ? open.runId : null,
    choices: "missingQuestionChoices" in open ? open.missingQuestionChoices : [] };
}

export async function answerLabWorkerQuestion(
  input: { application_id?: unknown; run_id?: unknown; question?: unknown; answer?: unknown; value_type?: unknown }, keyName: string,
) {
  const actor = await requireTicketActor(keyName,input.application_id);
  const applicationId = String(input.application_id ?? "");
  const access = await answerAccess(applicationId, actor.userId);
  if (!access.allowed) throw new Error("Only the assigned application engineer or a manager can answer this ticket.");
  return approveAiTicketAnswer(applicationId, actor.userId, {
    question: input.question, answer: input.answer, valueType: input.value_type ?? "text", runId: input.run_id, applyGlobally: false,
  }, undefined, undefined, !access.manager);
}
