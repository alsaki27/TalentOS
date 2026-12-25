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

import { resolveDestinationSnapshot } from "@/lib/ai/ai-apply-agents/destinationResolver";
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

  const listing = (job: Record<string, unknown>) => async () => new Response(
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { job } } })}</script>`,
    { status: 200, headers: { "content-type": "text/html" } });
  const greenhouseJob = { source: "grnhse", board_token: "acme", original_source_id: "5459611008", is_expired: false,
    apply_host: "job-boards.greenhouse.io", apply_url: "/applyclick/0/abc" };
  const resolve = (job: Record<string, unknown>) => runAiApplyDestinationResolver({
    sourceUrl: "https://hiring.cafe/viewjob/abc", approvedEmployerDomains: [], redirectChain: [], pageHtml: "",
  }, { applicationId: "app", candidateId: "candidate" }, { fetchImpl: listing(job) });

  it("does not trust page data after a redirect to another listing", () => {
    const pageHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { job: greenhouseJob } } })}</script>`;
    const from = (redirectChain: string[]) => resolveDestinationSnapshot({ sourceUrl: "https://hiring.cafe/viewjob/abc", approvedEmployerDomains: [], redirectChain, pageHtml });
    expect(from(["https://hiring.cafe/viewjob/other"]).selected).toBeNull();
    expect(from(["https://www.hiring.cafe/viewjob/abc"]).method).toBe("page_data");
  });

  it("builds the employer link from Hiring Cafe page data", async () => {
    mocks.getSetting.mockResolvedValue({ mode: "suggest" });
    const result = await resolve(greenhouseJob);
    expect(result.selected).toMatchObject({ method: "page_data",
      resolvedUrl: "https://job-boards.greenhouse.io/acme/jobs/5459611008" });
    expect(mocks.recordSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      evidence: { candidateCount: 1, method: "page_data" } }));
  });

  it("reads the job number from the composite id", async () => {
    mocks.getSetting.mockResolvedValue({ mode: "suggest" });
    const result = await resolve({ ...greenhouseJob, original_source_id: "", id: "grnhse___acme___5459611008" });
    expect(result.selected?.resolvedUrl).toBe("https://job-boards.greenhouse.io/acme/jobs/5459611008");
  });

  it.each([
    ["expired", { is_expired: true }],
    ["on the employer's own site", { apply_host: "careers.acme.example" }],
    ["on LinkedIn", { source: "linkedin", apply_host: "www.linkedin.com" }],
    ["on Indeed", { source: "indeed", apply_host: "www.indeed.com" }],
    ["missing a job number", { original_source_id: "careers" }],
  ])("proposes nothing for a listing that is %s", async (_name, change) => {
    mocks.getSetting.mockResolvedValue({ mode: "suggest" });
    expect((await resolve({ ...greenhouseJob, ...change })).selected).toBeNull();
    expect(mocks.recordSuggestion).not.toHaveBeenCalled();
  });
});
