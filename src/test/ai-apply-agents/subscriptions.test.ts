import { describe, expect, it } from "vitest";
import { subscribedAgents } from "@/server/services/aiApplyAgents/subscriptions";

describe("AI Apply event subscriptions", () => {
  it("dispatches matching from worker results, then drafting from unmatched matches", () => {
    expect(subscribedAgents("worker_result_stored")).toEqual([
      "ai_apply_answer_matcher", "ai_apply_blocker_triage", "ai_apply_review_checker", "ai_apply_recovery_coordinator",
      "ai_apply_question_normaliser",
    ]);
    expect(subscribedAgents("agent_answer_matched")).toEqual(["ai_apply_answer_drafter"]);
  });
  it("queues the posting screener and deterministic destination resolver after routing", () => {
    expect(subscribedAgents("ticket_routed")).toEqual(["ai_apply_posting_screener", "ai_apply_destination_resolver"]);
  });
  it("maps the question and confirmation mail source events to their read-only agents", () => {
    expect(subscribedAgents("email_triaged")).toEqual(["ai_apply_receipt_matcher"]);
    expect(subscribedAgents("candidate_question_requested")).toEqual(["ai_apply_fact_request_writer"]);
    expect(subscribedAgents("candidate_reply_ingested")).toEqual(["ai_apply_fact_reply_parser"]);
  });
});
