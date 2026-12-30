import { beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ name: "Staff" }));
const details = vi.hoisted(() => vi.fn());
const approve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: [],
  requireCurrentUser: async () => ({ context: { profile: { user_id: "u1", display_name: user.name } } }),
}));
vi.mock("@/server/services/resumeEvidenceReleaseService", () => ({
  findResumeApprovalDetails: details, approveEvidenceResumeForApplication: approve,
  ResumeReleaseError: class extends Error {}, ResumeReleaseChangedError: class extends Error {},
}));

import { GET, POST } from "@/app/api/applications/[id]/resume-approval/route";

const context = { params: { id: "a1" } };
const post = () => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ revision: "r1" }) }) as never, context);

describe("resume approval", () => {
  beforeEach(() => {
    user.name = "Staff";
    approve.mockReset();
    details.mockResolvedValue({ revision: "r1", status: "draft", stage: "ready_for_muse" });
  });
  it("reports a cancelled approval", async () => {
    expect(await (await GET(new Request("http://x") as never, context)).json())
      .toEqual({ needsApproval: true, revision: "r1", updating: false });
  });
  it("approves the confirmed revision without moving the ticket", async () => {
    expect((await post()).status).toBe(200);
    expect(approve).toHaveBeenCalledWith("a1", "u1", "ready_for_muse", "r1");
  });
  it("refuses a Muse login", async () => {
    user.name = "MUSE1";
    expect((await post()).status).toBe(403);
    expect(approve).not.toHaveBeenCalled();
  });
});
