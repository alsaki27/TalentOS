import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/candidates/[id]/submission-records/route";
import { DismissalMigrationMissing } from "@/server/services/submissionSchema";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), approveSubmissionAnswer: vi.fn(), rejectSubmissionAnswer: vi.fn(),
  listCandidateSubmissionRecords: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireCurrentUser,
  MASTER_DATA_MANAGER_ROLES: ["admin", "manager"], ALL_USER_ROLES: ["staff", "manager", "admin"] }));
vi.mock("@/server/services/candidateApplicationFactsService", () => mocks);
vi.mock("@/server/services/submissionRecordService", () => mocks);
vi.mock("@/server/services/submissionSchema", () => ({ DismissalMigrationMissing: class extends Error {} }));
const id = crypto.randomUUID(), recordId = crypto.randomUUID(), reviewer = crypto.randomUUID();
const url = `http://localhost/api/candidates/${id}/submission-records`;
const params = { params: { id } };
function patch(body: object, origin = "http://localhost") {
  return PATCH(new Request(url, { method: "PATCH", body: JSON.stringify(body), headers: { origin } }), params);
}

describe("review API", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("TALENTOS_BASE_URL", "http://localhost");
    mocks.requireCurrentUser.mockResolvedValue({ context: { profile: { user_id: reviewer } } });
  });
  it("uses the authenticated reviewer and stored values", async () => {
    mocks.approveSubmissionAnswer.mockResolvedValue("approved");
    expect((await patch({ recordId, action:"approve", userId:"forged", answer:"forged" })).status).toBe(200);
    expect(mocks.requireCurrentUser).toHaveBeenCalledWith(["staff","manager","admin"]);
    expect(mocks.approveSubmissionAnswer).toHaveBeenCalledWith(id, recordId, reviewer, undefined);
  });
  it("checks access, origin and valid IDs before mutations", async () => {
    mocks.requireCurrentUser.mockResolvedValueOnce({ response:new Response(null,{status:403}) });
    expect((await patch({ recordId, action:"reject" })).status).toBe(403);
    expect((await patch({ recordId, action:"reject" }, "https://other.test")).status).toBe(403);
    expect((await patch({ recordId:"invalid", action:"reject" })).status).toBe(400);
    expect(mocks.rejectSubmissionAnswer).not.toHaveBeenCalled();
  });
  it("does not report a stale rejection as a success", async () => {
    mocks.rejectSubmissionAnswer.mockResolvedValue(null);
    expect((await patch({ recordId, action:"reject" })).status).toBe(409);
    expect(mocks.rejectSubmissionAnswer).toHaveBeenCalledWith(id, recordId, reviewer);
  });
  it("explains that removal needs the migration instead of failing blindly", async () => {
    mocks.rejectSubmissionAnswer.mockRejectedValue(new DismissalMigrationMissing());
    const response = await patch({ recordId, action:"reject" });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/migration 185/);
  });
  it("passes the reviewer's resolution through and returns the prompt without saving", async () => {
    mocks.approveSubmissionAnswer.mockResolvedValue({ result: "exists", question: "City", incoming: "Leeds", identical: false,
      existing: [{ value: "London", state: "approved" }] });
    const response = await patch({ recordId, action: "approve" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ result: "exists", incoming: "Leeds" });
    expect(mocks.approveSubmissionAnswer).toHaveBeenLastCalledWith(id, recordId, reviewer, undefined);
    mocks.approveSubmissionAnswer.mockResolvedValue("approved");
    expect((await patch({ recordId, action: "approve", resolution: "overlap" })).status).toBe(200);
    expect(mocks.approveSubmissionAnswer).toHaveBeenLastCalledWith(id, recordId, reviewer, "overlap");
    mocks.approveSubmissionAnswer.mockResolvedValue("kept");
    expect(await (await patch({ recordId, action: "approve", resolution: "keep_previous" })).json()).toEqual({ result: "kept" });
  });
  it("rejects unknown resolutions and resolutions on a removal", async () => {
    mocks.approveSubmissionAnswer.mockClear();
    expect((await patch({ recordId, action: "approve", resolution: "merge" })).status).toBe(400);
    expect((await patch({ recordId, action: "reject", resolution: "overlap" })).status).toBe(400);
    expect(mocks.approveSubmissionAnswer).not.toHaveBeenCalled();
    expect(mocks.rejectSubmissionAnswer).not.toHaveBeenCalled();
  });
  it("validates review status filters", async () => {
    expect((await GET(new Request(url+"?status=bogus"), params)).status).toBe(400);
    mocks.listCandidateSubmissionRecords.mockResolvedValue({ records:[], total:0 });
    expect((await GET(new Request(url+"?status=verified"), params)).status).toBe(200);
    expect(mocks.listCandidateSubmissionRecords).toHaveBeenCalledWith(id,"",1,25,"verified");
  });
});
