import { isAutomationEffective } from "../automationControls";
import { subscribedAgents } from "./subscriptions";
import { isTicketEventRecordingAvailable } from "./ticketEvents";

// Never reference the optional agent tables on an older installation. The
// automation controls include the environment ceiling and Pause all.
export async function answerChecksEnabled(): Promise<boolean> {
  return process.env.AI_APPLY_AGENTS_ENABLED === "true" &&
    subscribedAgents("worker_result_stored").includes("ai_apply_answer_matcher") &&
    await isAutomationEffective("ai_apply_agent_dispatcher") && await isTicketEventRecordingAvailable();
}

// Worker results are immutable. Project a short checking phase over the *same*
// request's durable outbox while the first attempt is pending or running.
// Retries, a cancelled request, a disabled agent or a stalled cron cannot hide
// a ticket indefinitely. A retry never removes a question already shown to staff.
export function checkingAnswersSql(job: "q" | "ai_job") {
  return `(${job}.status='needs_human' AND ${job}.browser_policy->>'kind'='ats_preparation'
    AND ${job}.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
    AND ${job}.completed_at > now() - interval '2 minutes'
    AND EXISTS (
      SELECT 1 FROM ai_apply_ticket_events ev
      JOIN ai_apply_outbox ob ON ob.event_id=ev.id
      JOIN ai_apply_agent_settings cfg ON cfg.automation_id=ob.automation_id
      WHERE ev.application_id=${job}.application_id AND ev.candidate_id=${job}.candidate_id
        AND ev.request_id=${job}.id::text AND cfg.mode<>'off'
        AND ((ev.event_type='worker_result_stored' AND ob.automation_id='ai_apply_answer_matcher')
          OR (ev.event_type='agent_answer_matched' AND ob.automation_id='ai_apply_answer_drafter'
            AND coalesce(ev.payload->>'matchAttempt','1')='1'))
        AND ((ob.status='pending' AND ob.attempts=0 AND ob.next_attempt_at<=now())
          OR (ob.status='running' AND ob.attempts=1 AND ob.locked_until>now()))
    )) IS TRUE`;
}
