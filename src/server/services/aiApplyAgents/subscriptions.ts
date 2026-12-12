import type { AiApplyAgentId } from "./aiApplyAgentSettings";

/** Event subscriptions for the agents already present in migration 173. */
export const AI_APPLY_EVENT_SUBSCRIPTIONS: Readonly<Record<string, readonly AiApplyAgentId[]>> = {
  ticket_routed: ["ai_apply_posting_screener"],
  worker_result_stored: ["ai_apply_answer_matcher", "ai_apply_answer_drafter", "ai_apply_blocker_triage"],
};

export function subscribedAgents(eventType: string): readonly AiApplyAgentId[] {
  return AI_APPLY_EVENT_SUBSCRIPTIONS[eventType] ?? [];
}
