import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/applications/[id]/ai-apply-human-proof/route";
import { HumanProofActions, matchesReview } from "@/app/ai-apply-queue/HumanProofPanel";

const mocks=vi.hoisted(()=>({auth:vi.fn(),report:vi.fn(),review:vi.fn(),read:vi.fn(),enabled:vi.fn()}));
vi.mock("@/lib/auth",()=>({APPLICATION_WORKER_ROLES:["admin","manager","application_engineer"],requireCurrentUser:mocks.auth}));
vi.mock("@/server/services/aiApplyProofEvidence",()=>({readProofEvidence:mocks.read,reviewProofEvidence:mocks.review}));
vi.mock("@/server/services/aiApplyHumanProof",()=>({humanProofEnabled:mocks.enabled,reportHumanSubmission:mocks.report}));
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",actor="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const url="http://localhost/api/applications/"+id+"/ai-apply-human-proof";
const params={params:{id}};
const get=()=>GET(new Request(url),params);
const post=(body:unknown,origin="http://localhost")=>POST(new Request(url,{
  method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)
}),params);
beforeEach(()=>{
  vi.resetAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.auth.mockResolvedValue({context:{user:{id:actor}},response:null});
});
it("requires staff and correct origin and rejects legacy final actions on the human report path",async()=>{
  mocks.auth.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await get()).status).toBe(403);
  expect(mocks.auth).toHaveBeenCalledWith(["admin","manager","application_engineer"]);
  expect((await post({action:"report_submitted"},"https://external.invalid")).status).toBe(403);
  expect((await post({action:"submit"})).status).toBe(400);
  expect((await post({action:"report_submitted",body:"a".repeat(17000)})).status).toBe(413);
  mocks.enabled.mockReturnValue(false);
  expect((await get()).status).toBe(404);
  expect((await post({action:"verify_receipt"})).status).toBe(404);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.report).not.toHaveBeenCalled();
  expect(mocks.review).not.toHaveBeenCalled();
});
it("binds staff identity from the session, keeps reporting separate, and never caches proof status",async()=>{
  mocks.read.mockResolvedValue({state:"review"});
  expect((await get()).headers.get("cache-control")).toContain("no-store");
  expect(mocks.read).toHaveBeenCalledWith(id,actor);
  mocks.report.mockResolvedValue({state:"proof_pending"});
  const body={action:"report_submitted",requestId:id};
  expect(await (await post(body)).json()).toEqual({state:"proof_pending"});
  expect(mocks.report).toHaveBeenCalledWith(id,actor,body);
  expect(mocks.review).not.toHaveBeenCalled();
  mocks.review.mockRejectedValue(Error("private file reference"));
  const receipt=await post({action:"verify_receipt"});
  expect(receipt.status).toBe(503);
  expect(await receipt.text()).not.toContain("private file");
});
it("never offers an old review for reporting or a second submission for missing proof",()=>{
  const review={state:"review" as const,requestId:id,attempt:2,proofs:[]};
  expect(matchesReview(review,id,2,"review_ready")).toBe(true);
  expect(matchesReview(review,id,2,"expired")).toBe(true);
  expect(matchesReview(review,actor,2,"review_ready")).toBe(false);
  expect(matchesReview(review,id,1,"review_ready")).toBe(false);
  expect(matchesReview(review,id,2,"proof_pending")).toBe(false);
  const render=(state:"review"|"proof_pending"|"staff_verified",choices=false)=>renderToStaticMarkup(createElement(HumanProofActions,{
    applicationId:id,view:{...review,state,proofs:choices?[{id,stamp:"d".repeat(64),uploadedAt:"2026-12-20T12:00:00Z"}]:[]},
    busy:false,send:()=>{}
  }));
  expect(render("review")).toContain("I already submitted");
  expect(render("proof_pending")).toContain("Do not submit again");
  expect(render("proof_pending")).not.toContain("I already submitted");
  expect(render("proof_pending")).not.toContain("Verify receipt");
  const verify=render("proof_pending",true);
  for(const text of ["Employer on receipt","Requisition on receipt","View ticket proof","Verify receipt"])expect(verify).toContain(text);
  expect(verify).not.toContain("d".repeat(64));
  expect(render("staff_verified")).toContain("Stage unchanged");
  expect(render("staff_verified")).not.toContain("Verify receipt");
});
