import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, execute: mocks.execute }));

import { decideAiApplySuggestionForViewer, listAiApplySuggestionDesk } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";

describe("AE AI Apply suggestion desk", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("limits ordinary AEs to tickets assigned to them", async () => {
    mocks.query.mockResolvedValue([]);
    await listAiApplySuggestionDesk("10000000-0000-4000-8000-000000000001", false);
    expect(mocks.query.mock.calls[0][0]).toContain("app.assigned_to_user_id=$1::uuid");
    expect(mocks.query.mock.calls[0][1]).toEqual(["10000000-0000-4000-8000-000000000001", false]);
  });

  it("allows managers to review all proposed suggestions", async () => {
    mocks.query.mockResolvedValue([]);
    await listAiApplySuggestionDesk("10000000-0000-4000-8000-000000000002", true);
    expect(mocks.query.mock.calls[0][0]).toContain("$2::boolean OR app.assigned_to_user_id");
    expect(mocks.query.mock.calls[0][1][1]).toBe(true);
  });

  it("does not decide a stale or inaccessible suggestion", async () => {
    mocks.execute.mockResolvedValue({ rowCount: 0 });
    await expect(decideAiApplySuggestionForViewer({
      suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false, decision: "accepted",
    })).resolves.toBe(false);
    expect(mocks.execute.mock.calls[0][0]).toContain("app.assigned_to_user_id=$2::uuid");
  });

  it("binds a decision to the viewer and only the still-proposed row", async () => {
    mocks.execute.mockResolvedValue({ rowCount: 1 });
    await expect(decideAiApplySuggestionForViewer({
      suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false, decision: "edited", payload: { note: "checked" },
    })).resolves.toBe(true);
    expect(mocks.execute.mock.calls[0][0]).toContain("s.status='proposed'");
    expect(mocks.execute.mock.calls[0][1]).toEqual(["10000000-0000-4000-8000-000000000003",
      "10000000-0000-4000-8000-000000000001", "edited", false, JSON.stringify({ note: "checked" })]);
  });
});
