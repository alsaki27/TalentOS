import { describe, expect, it } from "vitest";
import { AI_APPLY_AGENT_IDS, isAutoAllowed, isAiApplyAgentId, isAutoModeApproved, validateAgentMode } from "@/server/services/aiApplyAgents/aiApplyAgentSettings";

describe("AI Apply agent settings rules", () => {
  it("registers recovery with the other agents and disallows automatic execution", () => {
    expect(AI_APPLY_AGENT_IDS).toHaveLength(14);
    expect(isAiApplyAgentId("ai_apply_recovery_coordinator")).toBe(true);
    expect(validateAgentMode("ai_apply_recovery_coordinator","auto")).toContain("not allowed");
    expect(isAiApplyAgentId("ai_apply_destination_resolver")).toBe(true);
    expect(validateAgentMode("ai_apply_freefall","auto")).toContain("not allowed");
    expect(isAiApplyAgentId("ai_apply_answer_matcher")).toBe(true);
    expect(isAiApplyAgentId("unknown_agent")).toBe(false);
  });

  it("refuses auto mode for display-only and drafting agents", () => {
    expect(isAutoAllowed("ai_apply_answer_drafter")).toBe(false);
    expect(isAutoAllowed("ai_apply_review_checker")).toBe(false);
    expect(validateAgentMode("ai_apply_answer_drafter", "auto")).toContain("not allowed");
  });

  it("allows mode validation for explicitly auto-capable agents", () => {
    expect(validateAgentMode("ai_apply_answer_matcher", "auto")).toContain("owner approval");
    expect(validateAgentMode("ai_apply_answer_matcher", "shadow")).toBeNull();
  });

  it("requires the deployment owner allowlist before enabling auto mode", () => {
    const previous = process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
    process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS = "ai_apply_answer_matcher,ai_apply_lab_digest";
    try {
      expect(isAutoModeApproved("ai_apply_answer_matcher")).toBe(true);
      expect(isAutoModeApproved("ai_apply_answer_drafter")).toBe(false);
      expect(validateAgentMode("ai_apply_answer_matcher", "auto")).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
      else process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS = previous;
    }
  });
});
