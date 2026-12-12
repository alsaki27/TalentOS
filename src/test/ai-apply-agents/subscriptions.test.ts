import { describe, expect, it } from "vitest";
import { subscribedAgents } from "@/server/services/aiApplyAgents/subscriptions";

describe("AI Apply event subscriptions", () => {
  it("dispatches answer drafting only for stored missing-answer results", () => {
    expect(subscribedAgents("worker_result_stored")).toEqual([
      "ai_apply_answer_matcher", "ai_apply_blocker_triage", "ai_apply_answer_drafter",
    ]);
  });
  it("queues the posting screener after a ticket is routed", () => {
    expect(subscribedAgents("ticket_routed")).toEqual(["ai_apply_posting_screener"]);
  });
  it("does not queue handlers for event types without a complete contract", () => {
    for (const event of ["final_review_ready", "email_triaged", "candidate_question_requested", "candidate_reply_ingested"]) {
      expect(subscribedAgents(event)).toEqual([]);
    }
  });
});
