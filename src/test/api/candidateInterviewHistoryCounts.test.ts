import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  ALL_USER_ROLES: ["admin", "manager", "application_engineer"],
  getCurrentUserContext: async () => ({ profile: { role: "manager" } }),
}));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
import { GET } from "@/app/api/candidates/[id]/applications/dashboard/route";

const rows = [
  { application_id: "1", status: "interview", has_interview_history: true, source_type: null },
  { application_id: "2", status: "offer", has_interview_history: true, source_type: null },
  { application_id: "3", status: "rejected", has_interview_history: true, source_type: null },
  { application_id: "4", status: "rejected", has_interview_history: false, source_type: null },
  { application_id: "6", status: "withdrawn", has_interview_history: true, source_type: "custom_interview" },
  { application_id: "5", status: "replied", has_interview_history: true, source_type: "custom_interview" },
].map((row) => ({
  application_stage: row.status, job_title: "Engineer", company_name: "Employer", job_source: "manual",
  interview_stages: row.has_interview_history ? [{ round_number: 1, status: "completed" }, { round_number: 2, status: "completed" }] : [],
  ...row,
}));
async function dashboard(params = "") {
  const response = await GET(new NextRequest("http://localhost/api/candidates/fixture/applications/dashboard?" + params), { params: { id: "fixture" } });
  expect(response.status).toBe(200);
  return response.json();
}
beforeEach(() => {
  mocks.query.mockReset().mockImplementation(async (sql: string) => sql.includes("FROM applications a") ? rows : []);
});
describe("candidate interview counts and filters", () => {
  it("counts each job once in Interview and retains its current outcome and total", async () => {
    const data = await dashboard();
    expect(data.total).toBe(6);
    expect(data.statusCounts).toMatchObject({ Interview: 6, Offer: 1, Rejected: 2, Withdrawn: 1 });
    expect(data.currentStatusCounts).toMatchObject({ Interview: 2, Offer: 1, Rejected: 2, Withdrawn: 1 });
    expect(Object.values<number>(data.sourceCounts).reduce((sum, value) => sum + value, 0)).toBe(6);
  });
  it("keeps outcomes in the Interview filter with correct pagination", async () => {
    const data = await dashboard("statusGroup=Interview&pageSize=2&page=2&sort=applied_at&order=asc");
    expect(data.total).toBe(6);
    expect(data.applications.map((row: { application_id: string }) => row.application_id)).toEqual(["3", "4"]);
    expect(data.applications[0].status_group).toBe("Rejected");
    expect(data.applications[1].status_group).toBe("Rejected");
  });
  it("keeps direct rejections visible in Rejected and scopes custom interview counts", async () => {
    expect((await dashboard("statusGroup=Rejected")).applications).toHaveLength(2);
    const custom = await dashboard("sourceType=custom_interview&statusGroup=Interview&source=custom_interview&search=engineer");
    expect(custom.total).toBe(2);
    expect(custom.statusCounts).toMatchObject({ Interview: 2, Rejected: 0, Withdrawn: 1 });
  });
  it("separates Withdrawn from Rejected without exposing private notes in records", async () => {
    const withdrawn = await dashboard("statusGroup=Withdrawn");
    expect(withdrawn.total).toBe(1);
    expect(withdrawn.applications[0]).toMatchObject({ application_id: "6", status_group: "Withdrawn" });
    expect(withdrawn.applications[0]).not.toHaveProperty("notes");
    const [sql] = mocks.query.mock.calls.find(([query]) => query.includes("FROM applications a"))!;
    expect(sql).not.toContain("a.notes");
    const rejected = await dashboard("statusGroup=Rejected");
    expect(rejected.applications.map((row: { status: string }) => row.status)).toEqual(["rejected", "rejected"]);
  });
});
