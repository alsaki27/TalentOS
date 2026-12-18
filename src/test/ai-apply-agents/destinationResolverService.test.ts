import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSetting: vi.fn(), recordRun: vi.fn(), recordSuggestion: vi.fn(), runAgent: vi.fn() }));

vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({
  getAiApplyAgentSetting: mocks.getSetting,
}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({
  recordAiApplyAgentRun: mocks.recordRun,
  recordAiApplyAgentSuggestion: mocks.recordSuggestion,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: mocks.runAgent }));

import { runAiApplyDestinationResolver } from "@/server/services/aiApplyAgents/destinationResolverService";

describe("destination resolver diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSetting.mockResolvedValue({ automation_id: "ai_apply_destination_resolver", mode: "shadow" });
    mocks.recordRun.mockResolvedValue("run-1");
  });

  it("persists a redacted transport diagnostic with an abstention", async () => {
    const context = { applicationId: "application-1", candidateId: "candidate-1" } as never;
    const result = await runAiApplyDestinationResolver({
      sourceUrl: "https://hiringcafe.com/jobs/role",
      redirectChain: [],
      pageHtml: "",
      approvedEmployerDomains: [],
    }, context, { fetchImpl: async () => { throw new Error("secret response token"); } });

    expect(result).toMatchObject({ mode: "shadow", outcome: "skipped", runId: "run-1", selected: null });
    expect(mocks.recordRun).toHaveBeenCalledWith(expect.objectContaining({
      outcome: "skipped",
      summary: { status: "unresolved", method: "none", diagnostic: "transport_error", candidateCount: 0 },
    }));
    expect(JSON.stringify(mocks.recordRun.mock.calls)).not.toContain("secret response token");
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });
  it("does not suggest approving the same posting again", async () => {
    mocks.getSetting.mockResolvedValue({mode:"suggest"});
    const result = await runAiApplyDestinationResolver({sourceUrl:"https://job-boards.greenhouse.io/vendor/jobs/321",
      approvedEmployerDomains:[],redirectChain:[],pageHtml:""},{applicationId:"app",candidateId:"candidate"});
    expect(result.selected).toBeNull();
    expect(mocks.recordSuggestion).not.toHaveBeenCalled();
  });
});
