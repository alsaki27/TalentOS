import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  role: vi.fn(), verify: vi.fn(), existing: vi.fn(), create: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  ASSIGNMENT_MANAGER_ROLES: ["admin"], hasRole:mocks.role,
  getCurrentUserContext:async()=>({profile:{user_id:"owner"}})
}));
vi.mock("@/server/db/neon",()=>({queryOne:mocks.verify}));
vi.mock("@/server/repositories/applicationsRepository",()=>({
  findExistingCandidateIdsForJob:mocks.existing,createApplications:mocks.create
}));
vi.mock("@/lib/activity",()=>({}));
vi.mock("@/lib/webhookEngine",()=>({}));
vi.mock("@/server/repositories/auditLogRepository",()=>({}));
vi.mock("@/server/services/applicationAiWorkflowService",()=>({}));
vi.mock("@/server/services/sourceOfTruthService",()=>({}));
vi.mock("@/lib/ai/routing",()=>({}));
vi.mock("@/server/services/extensionActivityService",()=>({}));
import { POST } from "@/app/api/applications/route";

function request(overrides = {}) {
 return POST(new NextRequest("https://talent.skarion.com/api/applications",{
  method:"POST",body:JSON.stringify({candidate_id:"candidate",job_id:"job",base_resume_id:"resume",
    status:"assigned",assigned_to_user_id:"owner",pipeline_review:true,source_type:"base_resume",...overrides})
 }));
}
beforeEach(()=>{vi.clearAllMocks(); mocks.role.mockReturnValue(true); mocks.verify.mockResolvedValue({});});
it("requires assignment permissions",async()=>{
 mocks.role.mockReturnValue(false);
 expect((await request()).status).toBe(403);
 expect(mocks.verify).not.toHaveBeenCalled();
});
it("rejects mismatched resumes and inactive jobs",async()=>{
 mocks.verify.mockResolvedValue(null);
 expect((await request()).status).toBe(409);
 expect(mocks.verify).toHaveBeenCalledWith(expect.stringContaining("j.is_active"),["job","resume","candidate",false]);
 expect(mocks.create).not.toHaveBeenCalled();
});
it("rejects changed owner, applied status, overrides and duplicate applications",async()=>{
 for(const extra of [{status:"applied"},{assigned_to_user_id:"other"},{candidate_resumes:{}}]){
   expect((await request(extra)).status).toBe(409);
 }
 mocks.existing.mockResolvedValue(new Set(["candidate"]));
 expect((await request()).status).toBe(409);
 expect(mocks.create).not.toHaveBeenCalled();
});
