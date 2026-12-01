import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUserContext: async () => ({ profile: { role: "manager" } }) }));
vi.mock("@/server/services/applicationInterviewAccess", () => ({
  getApplicationInterviewAccess: async () => ({ exists: true, allowed: true }),
}));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));

import { GET } from "@/app/api/applications/[id]/interviews/route";

beforeEach(() => mocks.query.mockReset());

describe("interview stage display numbers", () => {
  it("shows migrated screening as stage 1 without changing its saved round number", async () => {
    mocks.query.mockResolvedValue([
      { id: "interview-one", round_type: "interview", round_number: 1, scheduled_at: null },
      { id: "screening-one", round_type: "screening", round_number: 2, scheduled_at: null },
      { id: "interview-two", round_type: "interview", round_number: 3, scheduled_at: null },
    ]);
    const response = await GET(new NextRequest("http://localhost/api/applications/app-one/interviews"), { params: { id: "app-one" } });
    expect(response.status).toBe(200);
    const { stages } = await response.json();
    expect(stages.map((stage: { id: string; round_number: number; type_round_number: number }) =>
      [stage.id, stage.round_number, stage.type_round_number])).toEqual([
      ["interview-one", 1, 1], ["screening-one", 2, 1], ["interview-two", 3, 2],
    ]);
  });
});
