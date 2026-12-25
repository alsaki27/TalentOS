import type { AiApplyAgentId } from "./aiApplyAgentSettings";

/** Event subscriptions for the agents already present in migration 173. */
export const AI_APPLY_EVENT_SUBSCRIPTIONS: Readonly<Record<string, readonly AiApplyAgentId[]>> = {
  ticket_routed: ["ai_apply_posting_screener", "ai_apply_destination_resolver"],
  worker_result_stored: ["ai_apply_answer_matcher", "ai_apply_blocker_triage", "ai_apply_review_checker", "ai_apply_recovery_coordinator", "ai_apply_question_normaliser"],
  agent_answer_matched: ["ai_apply_answer_drafter"],
  email_triaged: ["ai_apply_receipt_matcher"],
  candidate_question_requested: ["ai_apply_fact_request_writer"],
  candidate_reply_ingested: ["ai_apply_fact_reply_parser"],
};

const answerAgents: readonly AiApplyAgentId[] = [
  "ai_apply_answer_matcher", "ai_apply_answer_drafter", "ai_apply_review_checker", "ai_apply_blocker_triage",
  "ai_apply_posting_screener", "ai_apply_question_normaliser", "ai_apply_destination_resolver",
];

// The navigator is synchronous and does not subscribe to the outbox.
// Keep unrelated subscriptions and previously queued work dormant on Cloudflare.
export function dispatchScope() {
  const scope = process.env.TALENTOS_OUTBOX_SCOPE;
  return scope === undefined || scope === "all" ? null : scope === "answers" ? answerAgents : [];
}

export function subscribedAgents(eventType: string): readonly AiApplyAgentId[] {
  const scope = dispatchScope();
  const agents = AI_APPLY_EVENT_SUBSCRIPTIONS[eventType] ?? [];
  return scope ? agents.filter(id => scope.includes(id)) : agents;
}
