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

  it("sends no password and records each finding once against an open ticket", async () => {
    database([]);
    run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run", output: { flags: [flag()] } });
    await auditCandidateAnswers(candidate);
    expect(JSON.stringify(run.mock.calls[0][0].input)).not.toContain("hunter2");
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ applicationId: "ticket", kind: "answer_audit_flag",
      payload: { answerId: "a", againstId: "b", revision: 1, againstRevision: 1 } });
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
