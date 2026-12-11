import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ requireUser:vi.fn(), audit:vi.fn() }));
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES:["admin","ae"], requireCurrentUser:mocks.requireUser }));
vi.mock("@/server/services/submissionRecordAuditService", () => ({ auditSubmissionRecordObservations:mocks.audit }));
import { GET } from "@/app/api/candidates/[id]/submission-records/audit/route";

const candidate = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const request = new Request(`https://talentos.test/api/candidates/${candidate}/submission-records/audit`);
beforeEach(() => { vi.clearAllMocks(); mocks.requireUser.mockResolvedValue({ response:null }); });

it("limits a review proposal preview to authenticated staff and one candidate", async () => {
  mocks.audit.mockResolvedValueOnce({complete:true,scanned:2,groups:[{status:"identity_hold",proposedAnswer:null}]});
  const response = await GET(request,{params:{id:candidate}});
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(mocks.audit).toHaveBeenCalledWith(candidate);
  expect((await response.json()).groups[0].proposedAnswer).toBeNull();
  expect((await GET(request,{params:{id:"bad"}})).status).toBe(404);
  expect(mocks.audit).toHaveBeenCalledTimes(1);
});

it("returns auth response before reading candidate observations", async () => {
  mocks.requireUser.mockResolvedValueOnce({response:new Response("Denied",{status:403})});
  expect((await GET(request,{params:{id:candidate}})).status).toBe(403);
  expect(mocks.audit).not.toHaveBeenCalled();
});
