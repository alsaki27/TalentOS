import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));

import { buildTicketContext, getCurrentWorkerResultQuestionEntries, getCurrentWorkerResultQuestions, invalidateTicketContext, ticketContextDigest } from "@/server/services/aiApplyAgents/ticketContext";

const APP = "11111111-1111-4111-8111-111111111111";
const CANDIDATE = "22222222-2222-4222-8222-222222222222";
const JOB = "33333333-3333-4333-8333-333333333333";
const noisyApplyUrl = "https://jobs.example.test/apply" + "?session" + "=fixture" + "#section" + "=fixture";

describe("shared AI Apply ticket context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateTicketContext();
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM applications")) return [{ candidateId: CANDIDATE, jobId: JOB }];
      if (sql.includes("FROM candidate_application_facts")) return [{ id: "fact-1", question: "Legal name", valueKind: "text", value: "Alex", revision: 2 }];
      if (sql.includes("FROM global_application_answers")) return [{ id: "global-1", question: "Work authorization policy", valueKind: "text", value: "See policy", revision: 1 }];
      if (sql.includes("FROM jobs")) return [{ title: "Engineer", company: "Example", applyUrl: noisyApplyUrl, postingExcerpt: "<b>Role</b>\nBuild systems" }];
      if (sql.includes("copilot_domain_profiles")) return [{ atsGuess: "greenhouse", structuralNotes: "Form has two steps. person@example.test https://jobs.example.test reset token=TOPSECRET" }];
      if (sql.includes("ai_apply_ticket_events")) return [{ stage: "preflight", eventType: "ticket_routed", actorType: "system", automationId: null, payload: { count: 2, secret: "strip", note: "safe" }, createdAt: "2026-12-12T12:00:00Z" }];
      if (sql.includes("candidate_employer_accounts")) return [{ portalOrigin: "https://jobs.example.test", state: "signin_submitted", updatedAt: "2026-12-12T12:00:00Z", credentialState: "confirmed" }];
      return [];
    });
  });

  it("returns only requested sections and sanitizes/bounds all shared context centrally", async () => {
    const result = await buildTicketContext(APP, ["candidateFacts", "job", "portalKnowledge", "priorEvents", "accountState"]);
    expect(result).toMatchObject({ applicationId: APP, candidateId: CANDIDATE, jobId: JOB,
      candidateFacts: [{ id: "fact-1", value: "Alex" }],
      job: { title: "Engineer", postingExcerpt: "Role Build systems", applyUrl: "https://jobs.example.test/apply" },
      portalKnowledge: { hostname: "jobs.example.test", atsGuess: "greenhouse", structuralNotes: "Form has two steps. [redacted-email] [redacted-url] reset [redacted-secret]" },
      priorEvents: [{ payload: { count: 2, note: "safe" } }],
      accountState: [{ state: "signin_submitted", credentialState: "confirmed" }] });
    expect(result).not.toHaveProperty("globalAnswers");
    expect(mocks.query).not.toHaveBeenCalledWith(expect.stringContaining("FROM global_application_answers"), expect.anything());
    expect(JSON.stringify(result)).not.toContain("encrypted_password");
    expect(result.job?.applyUrl).toBe("https://jobs.example.test/apply");
  });

  it("caches by application and exact needs briefly, and supports explicit invalidation", async () => {
    await buildTicketContext(APP, ["job"]);
    const callsAfterFirst = mocks.query.mock.calls.length;
    await buildTicketContext(APP, ["job"]);
    expect(mocks.query).toHaveBeenCalledTimes(callsAfterFirst);
    invalidateTicketContext(APP);
    await buildTicketContext(APP, ["job"]);
    expect(mocks.query.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it("rejects invalid identifiers and hashes context without logging its source", async () => {
    await expect(buildTicketContext("not-a-uuid", ["job"])).rejects.toThrow("Invalid application id");
    const digest = ticketContextDigest({ applicationId: APP, candidateId: CANDIDATE, jobId: null });
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("looks beyond 200 labels for the background matcher and never caches previous answers", async () => {
    const target = "Which tool did you use?";
    const approved = { candidateId: CANDIDATE, id: "personal", revision: 2, jobId: null,
      sourceKind: "candidate_attested", sourceRef: "staff", reviewState: "approved",
      reviewedBy: "actor", reviewedAt: "2026-01-01T00:00:00Z", disposition: "known",
      question: target, value: "NA", valueKind: "text" };
    const rows = Array.from({ length: 205 }, (_, i) => ({
      ...approved, question: "Other topic " + i, id: "other-" + i, state: "active",
    }));
    let facts = [...rows, approved];
    const globals = [...rows.map((row, i) => ({ ...row, question: "Shared " + i })),
      { ...approved, id: "shared", question: "Which method?", state: "active", value: "N/A" }];
    mocks.queryOne.mockResolvedValue({});
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM applications")) return [{ candidateId: CANDIDATE, jobId: JOB }];
      if (sql.includes("FROM candidate_application_facts")) return facts;
      if (sql.includes("FROM global_application_answers")) return globals;
      return [];
    });
    const read = () => buildTicketContext(APP, ["candidateFacts", "globalAnswers"], [target, "Which method?"]);
    const context = await read();
    expect(context.candidateFacts).toHaveLength(200);
    expect(context.candidateFacts?.[0]).toEqual({ id: "personal", revision: 2, question: target, valueKind: "text", value: "NA" });
    expect(context.globalAnswers).toHaveLength(200);
    expect(context.globalAnswers?.[0]).toMatchObject({ id: "shared", value: "N/A" });
    mocks.query.mockClear();
    const personal = await buildTicketContext(APP, ["candidateFacts"], [target]);
    expect(personal.candidateFacts?.[0]?.id).toBe("personal");
    expect(personal).not.toHaveProperty("globalAnswers");
    expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes("FROM global_application_answers"))).toBe(false);
    facts = [...rows, { ...approved, revision: 3, reviewState: "revoked" }];
    expect((await read()).candidateFacts?.some(f => f.id === "personal")).toBe(false);
  });

  it("reads questions only from the latest current needs-human AI Apply attempt", async () => {
    mocks.query.mockResolvedValueOnce([{ question: "What city?" }]);
    const questions = await getCurrentWorkerResultQuestions({
      requestId: "44444444-4444-4444-8444-444444444444", applicationId: APP, candidateId: CANDIDATE,
    });
    expect(questions).toEqual(["What city?"]);
    const [statement, params] = mocks.query.mock.calls[0];
    expect(statement).toContain("ORDER BY q.created_at DESC,q.id DESC LIMIT 1");
    expect(statement).toContain("q.status='needs_human'");
    expect(statement).toContain("q.queue_lane='ai_apply'");
    expect(statement).toContain("q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')");
    expect(params).toEqual(["44444444-4444-4444-8444-444444444444", APP, CANDIDATE]);
  });

  it("keeps raw question ordinality when non-string entries are filtered", async () => {
    mocks.query.mockResolvedValueOnce([
      { question: "Already approved?", rawIndex: 1 },
      { question: "Still pending?", rawIndex: 3 },
    ]);
    const questions = await getCurrentWorkerResultQuestionEntries({
      requestId: "44444444-4444-4444-8444-444444444444", applicationId: APP, candidateId: CANDIDATE,
    });
    expect(questions).toEqual([
      { question: "Already approved?", rawIndex: 1 },
      { question: "Still pending?", rawIndex: 3 },
    ]);
    expect(mocks.query.mock.calls[0][0]).toContain("jsonb_array_elements(");
    expect(mocks.query.mock.calls[0][0]).toContain("(item.ordinality - 1)::int AS \"rawIndex\"");
  });
});
