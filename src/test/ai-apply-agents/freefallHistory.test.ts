import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), runAgent: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, query: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: mocks.runAgent }));

import { guardBlockerTriage, type BlockerTriageInput } from "@/lib/ai/ai-apply-agents/blockerTriage";
import { runAiApplyBlockerTriage } from "@/server/services/aiApplyAgents/blockerTriageService";

const input: BlockerTriageInput = { reasonCode: "network_timeout", atsFamily: "greenhouse", portalOrigin: null, stepIndex: null,
  pageModel: { headings: [], labels: [], buttons: [], errors: [] }, reasonMessage: "network timeout" };
const retry = { lane: "retry", aeInstruction: "Retry once.", confidence: 0.9 } as const;

describe("triage after a failed Freefall recovery", () => {
  beforeEach(() => vi.clearAllMocks());

  it("may not choose the retry lane", async () => {
    mocks.queryOne.mockResolvedValue({ failed: true });
    await runAiApplyBlockerTriage(input, { applicationId: "app-1" });
    const options = mocks.runAgent.mock.calls[0][0];
    expect(options.guard(retry, options.input)).toEqual({ reject: "retry_after_failed_recovery" });
    expect(options.buildUserText(options.input)).not.toContain("recoveryFailed");
  });
  it("keeps the retry lane when no recovery has failed", async () => {
    mocks.queryOne.mockResolvedValue({ failed: false });
    await runAiApplyBlockerTriage(input, { applicationId: "app-1" });
    expect(guardBlockerTriage(retry, mocks.runAgent.mock.calls[0][0].input)).toEqual(retry);
  });
  it("does not read history for a stop that can never be retried", async () => {
    await runAiApplyBlockerTriage({ ...input, reasonCode: "unsupported_question_control" }, { applicationId: "app-1" });
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });
});
