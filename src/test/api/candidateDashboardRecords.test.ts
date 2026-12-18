import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  ALL_USER_ROLES: ["manager"],
  getCurrentUserContext: async () => ({ profile: { role: "manager" } }),
}));
vi.mock("@/server/db/neon", () => mocks);
import { GET } from "@/app/api/candidate-dashboard/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queryOne.mockResolvedValue({});
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes("AS raw_status")) return [
      { raw_status: "applied", n: 4 }, { raw_status: "interview", n: 2 },
      { raw_status: "offer", n: 1 }, { raw_status: "rejected", n: 3 }, { raw_status: "withdrawn", n: 2 },
    ];
    if (sql.includes("AS src")) return [{ src: "custom_interview", n: 12 }];
    if (sql.includes("COUNT(*) OVER()")) return [{
      application_id: "withdrawn-app", status: "withdrawn", source_type: "custom_interview",
      next_action: "Closed - no follow-up needed.",
      total_count: 1, interview_stages: [{ round_number: 1 }],
    }];
    if (sql.includes("FROM interview_preparation_files")) return [{ application_id: "withdrawn-app" }];
    return [];
  });
});

describe("dashboard application records", () => {
  it("returns separate outcomes, cumulative interviews and the candidate-table fields", async () => {
    const response = await GET(new NextRequest("http://localhost/api/candidate-dashboard?statusGroup=Withdrawn&source=custom_interview"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.statusCounts).toEqual({ Applied: 4, "In Progress": 0, Interview: 8, Offer: 1, Rejected: 3, Withdrawn: 2 });
    expect(data.currentStatusCounts.Interview).toBe(2);
    expect(Object.values<number>(data.currentStatusCounts).reduce((sum, n) => sum + n, 0)).toBe(12);
    expect(data.applications[0]).toMatchObject({ status_group: "Withdrawn", has_preparation: true });
    expect(data.applications[0]).not.toHaveProperty("notes");
    expect(data.applications[0]).not.toHaveProperty("total_count");
    const [sql, params] = mocks.query.mock.calls.find(([query]) => query.includes("COUNT(*) OVER()"))!;
    expect(params).toContainEqual(["withdrawn"]);
    expect(sql).not.toContain("a.notes");
    expect(sql).toContain("a.source_type = 'custom_interview'");
  });

  it("includes Withdrawn in the Interview filter and all recorded rounds in stage counts", async () => {
    await GET(new NextRequest("http://localhost/api/candidate-dashboard?statusGroup=Interview"));
    const [sql, params] = mocks.query.mock.calls.find(([query]) => query.includes("COUNT(*) OVER()"))!;
    expect(params).toContainEqual(["replied", "screening", "interview", "offer", "rejected", "withdrawn"]);
    const stagesSql = sql.slice(sql.indexOf("SELECT json_agg"), sql.indexOf(") stages ON true"));
    expect(stagesSql).not.toContain("<> 'cancelled'");
  });

  it("keeps records usable when an older schema lacks preparation files", async () => {
    const implementation = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM interview_preparation_files")) throw { code: "42P01" };
      return implementation(sql, params);
    });
    const response = await GET(new NextRequest("http://localhost/api/candidate-dashboard"));
    expect(response.status).toBe(200);
    expect((await response.json()).applications[0].has_preparation).toBe(false);
  });
});
