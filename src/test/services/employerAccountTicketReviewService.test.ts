import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryOne } = vi.hoisted(() => ({ queryOne:vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne, query:vi.fn() }));
import { recordEmployerAccountTicketReview } from "@/server/services/employerAccountTicketReviewService";

const applicationId = "9aab1bc1-414f-4d0c-805f-7f6f7c301771";
const candidateId = "0aab1bc1-414f-4d0c-805f-7f6f7c301772";
const sourceObservationId = "1aab1bc1-414f-4d0c-805f-7f6f7c301773";
const actorId = "2aab1bc1-414f-4d0c-805f-7f6f7c301774";
const idempotencyKey = "3aab1bc1-414f-4d0c-805f-7f6f7c301775";
const origin = "https://job-boards.greenhouse.io";
const source = {candidate_id:candidateId,source_candidate_id:candidateId,
  job_url:`${origin}/acme/jobs/42`,portal_origin:origin,portal_key:`${origin}/acme`,
  source_event_type:"signin_submitted",identity_matched:true};
const input = {state:"access_verified" as const,sourceObservationId,
  proofId:"4aab1bc1-414f-4d0c-805f-7f6f7c301776",idempotencyKey};

beforeEach(() => queryOne.mockReset());

describe("ticket-scoped employer account review", () => {
  it("rejects an observation from another candidate before writing", async () => {
    queryOne.mockResolvedValueOnce({...source,source_candidate_id:actorId});
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,input)).rejects.toThrow(/candidate/);
    expect(queryOne).toHaveBeenCalledTimes(1);
  });
  it("rejects a different or unresolved portal before writing", async () => {
    queryOne.mockResolvedValueOnce({...source,portal_key:`${origin}/other`});
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,input)).rejects.toThrow(/portal/);
    queryOne.mockResolvedValueOnce({...source,portal_key:`${origin}/unmapped`});
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,input)).rejects.toThrow(/portal/);
    expect(queryOne).toHaveBeenCalledTimes(2);
  });
  it("requires a reset observation for recovery and a challenge observation for challenge", async () => {
    queryOne.mockResolvedValueOnce(source);
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,
      {...input,state:"recovery_requested",proofId:null})).rejects.toThrow(/reset observation/);
    queryOne.mockResolvedValueOnce(source);
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,
      {...input,state:"challenge_required",proofId:null})).rejects.toThrow(/challenge observation/);
    expect(queryOne).toHaveBeenCalledTimes(2);
  });
  it("does not turn an unrecognized observed login into verified access", async () => {
    queryOne.mockResolvedValueOnce({...source,identity_matched:false});
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,input)).rejects.toThrow(/login email/);
    expect(queryOne).toHaveBeenCalledTimes(1);
  });
  it("writes only when the source and same-ticket image proof pass the database guard", async () => {
    const review = {id:"review",review_state:"access_verified"};
    queryOne.mockResolvedValueOnce(source).mockResolvedValueOnce(review);
    await expect(recordEmployerAccountTicketReview(applicationId,actorId,input)).resolves.toBe(review);
    const [statement,params] = queryOne.mock.calls[1];
    expect(statement).toContain("proof.application_id=a.id");
    expect(statement).toContain("proof.file_type IN ('image/png','image/jpeg','image/webp')");
    expect(statement).toContain("f.source_kind='candidate_attested'");
    expect(params).toContain(source.portal_key);
  });
});
