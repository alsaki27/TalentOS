import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryOne: vi.fn(), query: vi.fn(), execute: vi.fn(), transaction: vi.fn(),
  emailConfigured: vi.fn(), sendEmail: vi.fn(), setting: vi.fn(),
  currentEntries: vi.fn(), currentDetails: vi.fn(), threadStore: vi.fn(), emitEvent: vi.fn(),
  approveAnswer: vi.fn(),
}));

vi.mock("@/server/db/neon", () => ({
  queryOne: mocks.queryOne, query: mocks.query, execute: mocks.execute,
  sql: () => ({ transaction: mocks.transaction }),
}));
vi.mock("@/lib/emailService", () => ({
  isEmailDeliveryConfigured: mocks.emailConfigured, sendEmail: mocks.sendEmail,
}));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({ getAiApplyAgentSetting: mocks.setting }));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({
  getCurrentWorkerResultQuestionEntries: mocks.currentEntries,
  getCurrentWorkerResultQuestionDetails: mocks.currentDetails,
}));
vi.mock("@/server/services/aiApplyAgents/ticketEvents", () => ({
  isCandidateQuestionThreadStoreAvailable: mocks.threadStore,
  emitTicketEvent: mocks.emitEvent,
}));
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({ approveAiTicketAnswer: mocks.approveAnswer }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error { constructor(public status: number, message: string) { super(message); } },
}));

import { approveCandidateReplySuggestion, bindCandidateQuestionReply, sendCandidateQuestionSuggestion } from "@/server/services/aiApplyAgents/candidateQuestionLoop";

const app = "11111111-1111-4111-8111-111111111111";
const candidate = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const suggestionId = "44444444-4444-4444-8444-444444444444";
const inboundId = "55555555-5555-4555-8555-555555555555";
const actor = "66666666-6666-4666-8666-666666666666";
const question = "Which city is your preferred work location?";
const writerPayload = {
  subject: "A few quick application questions",
  bodyText: `Hi Sam,\n\nCould you please answer these application questions?\n\n${question}\n\nThanks,\nSkarion`,
  questions: [{ questionKey: "worker-question-0", displayQuestion: question }],
};

function suggestionRow(overrides: Record<string, unknown> = {}) {
  return { id:suggestionId,status:"proposed",kind:"candidate_fact_request",payload:writerPayload,
    source_request_id:requestId,source_email_communication_id:null,source_question_index:0,
    application_id:app,candidate_id:candidate,assigned_to_user_id:actor,
    candidate_name:"Sam Rivera",candidate_email:"sam@candidate.local.test",...overrides };
}

function transactionMock() {
  mocks.transaction.mockImplementation(async (callback: (tx: { query: () => Promise<unknown> }) => Promise<unknown>[]) => {
    const tasks = callback({ query: vi.fn().mockResolvedValue(undefined) });
    await Promise.all(tasks);
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.emailConfigured.mockReturnValue(true);
  mocks.sendEmail.mockResolvedValue({ success:true,logId:"77777777-7777-4777-8777-777777777777" });
  mocks.setting.mockResolvedValue({ automation_id:"ai_apply_fact_request_writer",mode:"suggest" });
  mocks.currentEntries.mockResolvedValue([{ rawIndex:0,question }]);
  mocks.currentDetails.mockResolvedValue({ question,rawIndex:0,options:[],valueKind:"text" });
  mocks.threadStore.mockResolvedValue(true);
  mocks.emitEvent.mockResolvedValue(undefined);
  mocks.execute.mockResolvedValue({ rowCount:1 });
  transactionMock();
});

describe("candidate question loop", () => {
  it("requires suggest/auto mode before an AE-authorized send", async () => {
    mocks.queryOne.mockResolvedValueOnce(suggestionRow());
    mocks.setting.mockResolvedValueOnce({ mode:"shadow" });
    await expect(sendCandidateQuestionSuggestion({ suggestionId,viewerId:actor,canManage:false })).rejects.toThrow(/suggest or auto/);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("sends only the exact guarded candidate question after AE action and treats retry as idempotent", async () => {
    mocks.queryOne.mockResolvedValueOnce(suggestionRow()).mockResolvedValueOnce({ id:"88888888-8888-4888-8888-888888888888" });
    const first = await sendCandidateQuestionSuggestion({ suggestionId,viewerId:actor,canManage:false });
    expect(first).toEqual({ sent:true,duplicate:false });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to:"sam@candidate.local.test",subject:"A few quick application questions",candidateId:candidate,sentBy:actor,
    }));
    expect(mocks.sendEmail.mock.calls[0][0].body).toContain("Which city is your preferred work location?");

    mocks.queryOne.mockReset().mockResolvedValueOnce(suggestionRow({ status:"accepted" }))
      .mockResolvedValueOnce({ id:"88888888-8888-4888-8888-888888888888" });
    expect(await sendCandidateQuestionSuggestion({ suggestionId,viewerId:actor,canManage:false }))
      .toEqual({ sent:true,duplicate:true });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
  });

  it("binds only a sent question to an inbound email from that candidate", async () => {
    mocks.queryOne.mockResolvedValueOnce({ candidateId:candidate,assignedTo:actor })
      .mockResolvedValueOnce({ sentAt:"2026-12-12T14:00:00Z" }).mockResolvedValueOnce({ threadId:"thread-1" });
    const result = await bindCandidateQuestionReply({ applicationId:app,requestId,questionIndex:0,
      emailCommunicationId:inboundId,viewerId:actor,canManage:false });
    expect(result).toEqual({ bound:true,duplicate:false });
    expect(mocks.queryOne).toHaveBeenNthCalledWith(3,expect.stringContaining("e.direction='inbound'"),
      [inboundId,candidate,"2026-12-12T14:00:00Z"]);
    expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("email_communication_id"),
      [app,candidate,requestId,"thread-1",inboundId,0,actor,false]);
    expect(mocks.emitEvent).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      eventType:"candidate_reply_ingested",requestId:inboundId,
      idempotencyKey:`candidate_reply_ingested:${inboundId}:${requestId}:0`,
    }));
  });

  it("refuses an email that is not from the candidate and does not enqueue parsing", async () => {
    mocks.queryOne.mockResolvedValueOnce({ candidateId:candidate,assignedTo:actor })
      .mockResolvedValueOnce({ sentAt:"2026-12-12T14:00:00Z" }).mockResolvedValueOnce(null);
    await expect(bindCandidateQuestionReply({ applicationId:app,requestId,questionIndex:0,
      emailCommunicationId:inboundId,viewerId:actor,canManage:false })).rejects.toThrow(/inbound email sent by this candidate/);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.emitEvent).not.toHaveBeenCalled();
  });

  it("rejects a concurrent second inbound email for a question already bound to another message", async () => {
    const competingInboundId = "77777777-7777-4777-8777-777777777777";
    mocks.queryOne.mockResolvedValueOnce({ candidateId:candidate,assignedTo:actor })
      .mockResolvedValueOnce({ sentAt:"2026-12-12T14:00:00Z" }).mockResolvedValueOnce({ threadId:"thread-2" })
      .mockResolvedValueOnce({ assignedTo:actor }).mockResolvedValueOnce({ emailCommunicationId:inboundId });
    mocks.execute.mockResolvedValueOnce({ rowCount:0 });
    await expect(bindCandidateQuestionReply({ applicationId:app,requestId,questionIndex:0,
      emailCommunicationId:competingInboundId,viewerId:actor,canManage:false })).rejects.toThrow(/different inbound reply is already bound/);
    expect(mocks.emitEvent).not.toHaveBeenCalled();
  });

  it("learns an AE-approved candidate reply through the canonical answer service exactly once", async () => {
    const parserPayload = { answers:[{ questionKey:"worker-question-0",value:"Morning",valueKind:"option",
      quote:"Morning",confidence:0.99 }],unanswered:[],sourceRequestId:requestId,
      sourceEmailCommunicationId:inboundId,questionIndices:[0] };
    mocks.queryOne.mockResolvedValueOnce(suggestionRow({ automation_id:"ai_apply_fact_reply_parser",kind:"candidate_email_answer",
      payload:parserPayload,source_email_communication_id:inboundId }))
      .mockResolvedValueOnce({ body:"Morning works best for me.",sender:"sam@candidate.local.test",
        email:"sam@candidate.local.test",requestId,questionIndex:0 });
    mocks.currentDetails.mockResolvedValueOnce({ question,rawIndex:0,options:["Morning","Evening"],valueKind:"option" });
    mocks.approveAnswer.mockResolvedValue({ approved:true });
    const result = await approveCandidateReplySuggestion({ suggestionId,viewerId:actor,canManage:false });
    expect(result).toEqual({ approved:true,idempotent:false });
    expect(mocks.approveAnswer).toHaveBeenCalledOnce();
    expect(mocks.approveAnswer).toHaveBeenCalledWith(app,actor,{
      question,valueType:"option",answer:"Morning",runId:requestId,applyGlobally:false,
    },undefined,{ sourceKind:"candidate_attested",sourceRef:`candidate-reply:${inboundId}` });
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.execute.mock.calls[0][0]).toContain("status='accepting'");
    expect(mocks.execute.mock.calls[1][0]).toContain("status='accepted'");
  });

  it("refuses an unanswered-only candidate reply before claiming approval or saving facts", async () => {
    const parserPayload = { answers:[],unanswered:["worker-question-0"],sourceRequestId:requestId,
      sourceEmailCommunicationId:inboundId,questionIndices:[0] };
    mocks.queryOne.mockResolvedValueOnce(suggestionRow({ automation_id:"ai_apply_fact_reply_parser",kind:"candidate_email_answer",
      payload:parserPayload,source_email_communication_id:inboundId }))
      .mockResolvedValueOnce({ body:"I am not sure yet.",sender:"sam@candidate.local.test",
        email:"sam@candidate.local.test",requestId,questionIndex:0 });

    await expect(approveCandidateReplySuggestion({ suggestionId,viewerId:actor,canManage:false }))
      .rejects.toMatchObject({ status:409,message:expect.stringMatching(/exactly one answer/) });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.approveAnswer).not.toHaveBeenCalled();
  });

  it("refuses a below-threshold candidate answer before claiming approval or saving facts", async () => {
    const parserPayload = { answers:[{ questionKey:"worker-question-0",value:"Boston",valueKind:"text",
      quote:"Boston",confidence:0.799 }],unanswered:[],sourceRequestId:requestId,
      sourceEmailCommunicationId:inboundId,questionIndices:[0] };
    mocks.queryOne.mockResolvedValueOnce(suggestionRow({ automation_id:"ai_apply_fact_reply_parser",kind:"candidate_email_answer",
      payload:parserPayload,source_email_communication_id:inboundId }))
      .mockResolvedValueOnce({ body:"Boston works for me.",sender:"sam@candidate.local.test",
        email:"sam@candidate.local.test",requestId,questionIndex:0 });

    await expect(approveCandidateReplySuggestion({ suggestionId,viewerId:actor,canManage:false }))
      .rejects.toMatchObject({ status:409,message:expect.stringMatching(/too uncertain/) });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.approveAnswer).not.toHaveBeenCalled();
  });

  it("refuses an ambiguous boolean candidate reply and releases its approval reservation", async () => {
    const parserPayload = { answers:[{ questionKey:"worker-question-0",value:"Sometimes",valueKind:"boolean",
      quote:"Sometimes",confidence:0.99 }],unanswered:[],sourceRequestId:requestId,
      sourceEmailCommunicationId:inboundId,questionIndices:[0] };
    mocks.queryOne.mockResolvedValueOnce(suggestionRow({ automation_id:"ai_apply_fact_reply_parser",kind:"candidate_email_answer",
      payload:parserPayload,source_email_communication_id:inboundId }))
      .mockResolvedValueOnce({ body:"Sometimes, depending on the week.",sender:"sam@candidate.local.test",
        email:"sam@candidate.local.test",requestId,questionIndex:0 });
    mocks.currentDetails.mockResolvedValueOnce({ question:"Can you work onsite?",rawIndex:0,options:[],valueKind:"boolean" });

    await expect(approveCandidateReplySuggestion({ suggestionId,viewerId:actor,canManage:false }))
      .rejects.toMatchObject({ status:409,message:expect.stringMatching(/yes\/no answer is ambiguous/) });
    expect(mocks.approveAnswer).not.toHaveBeenCalled();
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.execute).toHaveBeenNthCalledWith(1,expect.stringContaining("SET status='accepting'"),
      [suggestionId,actor,false]);
    expect(mocks.execute).toHaveBeenNthCalledWith(2,
      expect.stringContaining("SET status='proposed',decided_by=NULL,decided_at=NULL"),[suggestionId]);
  });

  it("withholds secret-bearing replies before learning or requeue", async () => {
    const parserPayload = { answers:[{ questionKey:"worker-question-0",value:"548911",valueKind:"text",
      quote:"verification code is 548911",confidence:0.99 }],unanswered:[] };
    mocks.queryOne.mockResolvedValueOnce(suggestionRow({ automation_id:"ai_apply_fact_reply_parser",kind:"candidate_email_answer",
      payload:parserPayload,source_email_communication_id:inboundId }))
      .mockResolvedValueOnce({ body:"My verification code is 548911.",sender:"sam@candidate.local.test",
        email:"sam@candidate.local.test",requestId,questionIndex:0 });
    mocks.currentDetails.mockResolvedValueOnce({ question,rawIndex:0,options:[],valueKind:"text" });
    await expect(approveCandidateReplySuggestion({ suggestionId,viewerId:actor,canManage:false })).rejects.toThrow(/secret|sensitive/);
    expect(mocks.approveAnswer).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
