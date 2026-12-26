import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardAnswerAuditor, type AuditFlag } from "@/lib/ai/ai-apply-agents/answerAuditor";
import { getApprovedApplicationAnswers } from "@/server/services/candidateApplicationFactsService";
import { auditCandidateAnswers, auditResumeFacts } from "@/server/services/aiApplyAgents/answerAuditorService";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), sql: vi.fn() }));
const run = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => db);
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: run }));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({ recordAiApplyAgentSuggestion: record }));

const candidate = "00000000-0000-4000-8000-000000000001";
const fact = (id: string, question: string, value: string) => ({ id, candidateId: candidate, revision: 1, reviewState: "approved",
  jobId: null, section: "application", question, value, valueKind: "text", disposition: "known", sourceKind: "document",
  sourceRef: "staff-entry:x", expiresAt: null, reviewedAt: "2026-12-01T00:00:00Z", reviewedBy: "x" });
const facts = [fact("a", "Are you willing to relocate?", "Yes"), fact("b", "Are you open to relocation?", "No"),
  fact("c", "Which tools do you know?", "AutoCAD"), fact("p", "Portal password", "hunter2")];
const flag = (over: Partial<AuditFlag> = {}): AuditFlag =>
  ({ answerId: "a", code: "contradicts_answer", againstId: "b", confidence: 0.9, ...over });

function database(openFlags: unknown[]) {
  db.queryOne.mockResolvedValue({});
  db.query.mockImplementation(async (text: string) => {
    if (text.includes("candidate_application_facts")) return facts;
    if (text.includes("payload->>'againstRevision'")) return openFlags;
    if (text.includes("FROM applications")) return [{ id: "ticket" }];
    return [];
  });
}

describe("answer auditor", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true"); });

  it("never flags a legal or self-identification answer except as a contradiction", () => {
    const input = { resumeFacts: [], answers: [{ id: "a", question: "Will you require visa sponsorship?", value: "No", kind: "text" },
      { id: "b", question: "Do you need sponsorship?", value: "Yes", kind: "text" }] };
    expect(guardAnswerAuditor({ flags: [flag({ code: "not_an_answer", againstId: null }), flag(), flag({ answerId: "b", againstId: "a" })] }, input))
      .toEqual({ flags: [flag()] });
    expect(guardAnswerAuditor({ flags: [flag({ againstId: "zz" })] }, input)).toHaveProperty("reject");
  });

  it("flags an answer about one employer only when it could reach another", () => {
    const flagged = (question: string) => (guardAnswerAuditor({ flags: [flag({ code: "wrong_company", againstId: null })] },
      { resumeFacts: [], answers: [{ id: "a", question, value: "I admire Acme's bridges.", kind: "text" }] }) as { flags: unknown[] }).flags.length;
    expect(["Why do you want to work at Acme?", "Why Acme?", "What is your interest in ACME?", "Why do you want to work here?"].map(flagged))
      .toEqual([0, 0, 0, 0]);
    expect(["Tell us about yourself", "What motivates you as an engineer?", "Cover letter"].map(flagged)).toEqual([1, 1, 1]);
  });

  it("sends no password and records each finding once against an open ticket", async () => {
    database([]);
    run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run", output: { flags: [flag({ answerId: "a1", againstId: "a2" })] } });
    await auditCandidateAnswers(candidate);
    expect(JSON.stringify(run.mock.calls[0][0].input)).not.toContain("hunter2");
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ applicationId: "ticket", kind: "answer_audit_flag",
      payload: { answerId: "a", againstId: "b", revision: 1, againstRevision: 1 } });
  });

  it("sends No as an answer, keeps dates, and leaves out bare contact details and answers kept for one job", async () => {
    db.queryOne.mockResolvedValue({});
    db.query.mockImplementation(async (text: string) => text.includes("candidate_application_facts") ? [
      { ...fact("n", "Are you open to relocation?", ""), value: false, valueKind: "boolean" }, fact("d", "Earliest start date", "2027-01-15"),
      fact("e", "Email", "x@example.com"), { ...fact("j", "Why this company?", "Your bridges"), jobId: "job" }] : []);
    run.mockResolvedValue({ mode: "shadow", outcome: "ok", runId: "run", output: { flags: [] } });
    await auditCandidateAnswers(candidate);
    expect(run.mock.calls[0][0].input.answers).toEqual([
      { id: "a1", question: "Are you open to relocation?", value: "No", kind: "yes_no" },
      { id: "a2", question: "Earliest start date", value: "2027-01-15", kind: "text" }]);
    expect(auditResumeFacts([{ experience: [{ title: "Engineer", startDate: "2020-2024" }] }])[0].text).toContain("2020-2024");
  });

  it.each([
    ["Do you currently require sponsorship?", "No", "Will you require sponsorship in the future?", "Yes", false],
    ["Are you authorized to work in the US?", "Yes", "Will you require sponsorship?", "Yes", false],
    ["Do you currently require sponsorship?", "No", "Will you now or in the future require sponsorship?", "Yes", false],
    ["Do you currently require sponsorship?", "Yes", "Will you now or in the future require sponsorship?", "No", true],
    ["Will you require sponsorship in the future?", "Yes", "Will you now or in the future require sponsorship?", "No", true],
    ["Are you authorized to work in Canada?", "No", "Are you authorized to work in the US?", "Yes", false],
    ["Are you a protected veteran?", "No", "Do you have a disability?", "Yes", false],
    ["Will you now or in the future require sponsorship?", "No", "Do you now, or will you in future, need visa sponsorship?", "Yes", true],
  ])("own statements: %s %s / %s %s", (one, oneValue, two, twoValue, kept) => {
    const input = { resumeFacts: [], answers: [{ id: "a", question: one, value: oneValue, kind: "yes_no" }, { id: "b", question: two, value: twoValue, kind: "yes_no" }] };
    expect(guardAnswerAuditor({ flags: [flag()] }, input)).toEqual({ flags: kept ? [flag()] : [] });
    expect(guardAnswerAuditor({ flags: [flag({ answerId: "b", againstId: "a" })] }, input)).toEqual({ flags: kept ? [flag({ answerId: "b", againstId: "a" })] : [] });
  });

  it("writes nothing in shadow mode", async () => {
    database([]);
    run.mockResolvedValue({ mode: "shadow", outcome: "ok", runId: "run", output: { flags: [flag()] } });
    await auditCandidateAnswers(candidate);
    expect(record).not.toHaveBeenCalled();
  });

  it("withholds both sides of an open contradiction from the worker's answers until one changes", async () => {
    database([]);
    expect((await getApprovedApplicationAnswers(candidate, "job")).answers).toMatchObject({
      "Are you willing to relocate?": "Yes", "Are you open to relocation?": "No" });
    database([{ answerId: "a", revision: "1", againstId: "b", againstRevision: "1" }]);
    const held = await getApprovedApplicationAnswers(candidate, "job");
    expect(held.answers).not.toHaveProperty("Are you willing to relocate?");
    expect(held.answers).not.toHaveProperty("Are you open to relocation?");
    expect(held.answers).toHaveProperty("Which tools do you know?");
    database([{ answerId: "a", revision: "1", againstId: "b", againstRevision: "2" }]);
    expect((await getApprovedApplicationAnswers(candidate, "job")).answers).toHaveProperty("Are you willing to relocate?");
  });

  it("turns a résumé into short lines without contact details", () => {
    const lines = auditResumeFacts([{ personalInfo: { email: "x@example.com" }, skills: [{ skills: ["AutoCAD"] }],
      experience: [{ title: "Design Engineer", company: "Halvard Fiber", bullets: ["Wrote to x@example.com"] }] }]);
    expect(lines.map(line => line.text).join(" ")).toContain("Halvard Fiber");
    expect(JSON.stringify(lines)).not.toContain("x@example.com");
  });
});
