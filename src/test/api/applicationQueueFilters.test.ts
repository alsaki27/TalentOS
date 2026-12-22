import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), list: vi.fn(), candidates: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireCurrentUser, APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"] }));
vi.mock("@/server/repositories/applicationsRepository", () => ({
  listApplicationQueue: mocks.list,
  listApplicationQueueCandidates: mocks.candidates,
}));
import { GET } from "@/app/api/application-queue/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCurrentUser.mockResolvedValue({ context: { profile: { user_id: "ae-1", role: "application_engineer" } }, response: null });
  mocks.list.mockResolvedValue({ items: [], total: 0, stats: {} });
  mocks.candidates.mockResolvedValue([]);
});

describe("application queue filters", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps 79 exact tickets intact on later AI queue pages", async () => {
    const search = Array.from({length:79},(_,i)=>`A#${41000+i}`).join(", ");
    const query = new URLSearchParams({view:"ai_apply_history",search,page:"4",pageSize:"25"});
    const result = await GET(new NextRequest(`https://talentos.test/api/application-queue?${query}`));
    expect(result.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
      search:"",page:4,pageSize:25,aiApplyFilters:expect.objectContaining({search}),
    }));
  });

  it("opens a specific ticket in the ordinary queue and rejects malformed ticket links", async () => {
    const ticket = "79eee42e-11be-4003-a04d-2eb08b83e7bb";
    await GET(new NextRequest(`https://talentos.test/api/application-queue?applicationId=${ticket}`));
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ applicationId: ticket, view: "all", userId: "ae-1" }));
    const invalid = await GET(new NextRequest("https://talentos.test/api/application-queue?applicationId=invalid"));
    expect(invalid.status).toBe(400);
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("reports each ticket’s own submission access without disclosing enrollment lists", async () => {
    const candidate = "8de187e7-e7a2-45ee-a69d-70a4a474b70e";
    const other = "703790ac-57eb-47b8-829d-eb9506bb580c";
    const ticket = "86cfe826-24bd-4cfb-ba9b-0108b256187c";
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", candidate);
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", ticket);
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED", "true");
    mocks.list.mockResolvedValue({ items: [
      { id: ticket, candidate_id: candidate }, { id: other, candidate_id: candidate }, { id: other, candidate_id: other },
    ], total: 3, stats: {} });
    const body = await (await GET(new NextRequest("https://talentos.test/api/application-queue"))).json();
    expect(body.linkedInBrowserSubmissionEnabled).toBe(true);
    expect(body.aiApplyResetBlockedReason).toBeNull();
    expect(body.items.map((item: { ai_apply_enrolled: boolean }) => item.ai_apply_enrolled)).toEqual([true,false,false]);
    expect(body).not.toHaveProperty("pilotCandidateIds");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED", "false");
    expect((await (await GET(new NextRequest("https://talentos.test/api/application-queue"))).json()).linkedInBrowserSubmissionEnabled).toBe(false);
  });

  it("reports an unavailable Reset before staff can send a rejected request", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "off");
    const request = () => new NextRequest("https://talentos.test/api/application-queue?view=ai_apply_history");
    expect(await (await GET(request())).json()).toMatchObject({ aiApplyResetBlockedReason: "pilot_not_configured" });
    mocks.requireCurrentUser.mockResolvedValueOnce({ context: { profile: { user_id: "viewer", role: "viewer" } }, response: null });
    expect(await (await GET(request())).json()).toMatchObject({ aiApplyResetBlockedReason: "permission_denied" });
  });
  it.each([
    ["", "ae_review_pending_newest"],
    ["sort=ae_review_pending_newest", "ae_review_pending_newest"],
    ["sort=ae_review_pending", "ae_review_pending"],
    ["sort=invalid", "ae_review_pending_newest"],
    ["sort=due", "due"],
  ])("normalizes %s to %s", async (search, sort) => {
    const response = await GET(new NextRequest(`https://talentos.test/api/application-queue?${search}`));
    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ sort }));
  });

  it.each([["30m", 30], ["1h", 60], ["2h", 120], ["3h", 180], ["12h", 720], ["24h", 1440], ["3d", 4320], ["7d", 10080]])(
    "preserves combined filters with the %s activity window", async (timeWindow, minutes) => {
      await GET(new NextRequest(`https://talentos.test/api/application-queue?sort=ae_review_pending&time_window=${timeWindow}&candidate_id=c-1&view=ae_review&stage=ready_for_review&owner=ae-1&work_mode=remote&fit_score=8_10&priority=high&review=pending&search=Engineer&page=2&pageSize=25`));
      expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
        sort: "ae_review_pending", timeWindowMinutes: minutes, candidateId: "c-1", view: "ae_review",
        stage: "ready_for_review", owner: "ae-1", workMode: "remote", fitScoreBand: "8_10",
        priority: "high", review: "pending", search: "Engineer", page: 2, pageSize: 25,
      }));
    },
  );

  it("requires authentication before returning rows or candidate choices", async () => {
    mocks.requireCurrentUser.mockResolvedValue({ context: null, response: new Response(null, { status: 401 }) });
    const response = await GET(new NextRequest("https://talentos.test/api/application-queue?options=candidates"));
    expect(response.status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.candidates).not.toHaveBeenCalled();
  });

  it("returns a retryable message when PostgreSQL shared memory is exhausted", async () => {
    mocks.list.mockRejectedValue(Object.assign(new Error("shared memory unavailable"), { code: "53100" }));
    const response = await GET(new NextRequest("https://talentos.test/api/application-queue"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "The queue is temporarily under database load. Please retry in a moment." });
  });

  it.each(["ai_apply", "ai_apply_attention", "ai_apply_history", "ai_apply_easy"])(
    "normalizes the candidate filter in %s without changing ordinary queue filters", async (view) => {
      const candidateId = "8de187e7-e7a2-45ee-a69d-70a4a474b70e";
      const url = new URL("https://talentos.test/api/application-queue");
      url.searchParams.set("view", view);
      url.searchParams.set("candidateId", candidateId.toUpperCase());
      url.searchParams.set("source", "linkedin");
      expect((await GET(new NextRequest(url))).status).toBe(200);
      expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
        view, aiApplyFilters: expect.objectContaining({ candidateId, source: "linkedin" }),
      }));
      url.searchParams.append("candidateId", candidateId);
      expect((await GET(new NextRequest(url))).status).toBe(400);
      expect(mocks.list).toHaveBeenCalledTimes(1);
    },
  );
});
