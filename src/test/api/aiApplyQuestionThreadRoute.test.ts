import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current:vi.fn(),bind:vi.fn() }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES:["admin","manager","application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES:["admin","manager"],
  hasRole:(profile:{role:string},roles:string[]) => roles.includes(profile.role),
  requireCurrentUser:mocks.current,
}));
vi.mock("@/server/services/aiApplyAgents/candidateQuestionLoop", () => ({ bindCandidateQuestionReply:mocks.bind }));

import { POST } from "@/app/api/applications/[id]/ai-apply-question-thread/route";

const applicationId="11111111-1111-4111-8111-111111111111";
const requestId="22222222-2222-4222-8222-222222222222";
const emailCommunicationId="33333333-3333-4333-8333-333333333333";
const actor="44444444-4444-4444-8444-444444444444";
const origin="https://talentos.example.test";
const makeRequest = (body:unknown) => new Request(`${origin}/api/applications/${applicationId}/ai-apply-question-thread`,{
  method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(body),
});

describe("candidate question reply binding route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    vi.stubEnv("TALENTOS_BASE_URL",origin);
    mocks.current.mockResolvedValue({ context:{user:{id:actor},profile:{user_id:actor,role:"application_engineer"}},response:null });
    mocks.bind.mockResolvedValue({bound:true,duplicate:false});
  });
  afterEach(() => vi.unstubAllEnvs());

  it("passes the exact AE-selected inbound email and question identity to the guarded binder", async () => {
    const response=await POST(makeRequest({requestId,questionIndex:2,emailCommunicationId}),{params:{id:applicationId}});
    expect(response.status).toBe(200);
    expect(mocks.bind).toHaveBeenCalledWith({applicationId,requestId,questionIndex:2,emailCommunicationId,
      viewerId:actor,canManage:false});
  });

  it("rejects a missing message binding before it can queue a parser event", async () => {
    const response=await POST(makeRequest({requestId,questionIndex:2}),{params:{id:applicationId}});
    expect(response.status).toBe(400);
    expect(mocks.bind).not.toHaveBeenCalled();
  });
});
