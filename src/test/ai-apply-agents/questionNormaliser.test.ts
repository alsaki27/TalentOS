import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildQuestionNormaliserUserText, guardQuestionNormaliser, parseQuestionNormaliser, type NormaliserMatch,
} from "@/lib/ai/ai-apply-agents/questionNormaliser";
import { withQuestionAliases } from "@/server/services/aiApplyAgents/questionAliases";
import { runQuestionNormaliser } from "@/server/services/aiApplyAgents/questionNormaliserService";
import type { CandidateApplicationFact } from "@/lib/candidateApplicationFacts";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const run = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => db);
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: run }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({ getAiApplyAgentSetting: async () => ({ mode: "suggest" }) }));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({ recordAiApplyAgentSuggestion: record }));

const source = { requestId: "r", applicationId: "a", candidateId: "c" };
const match = (key: string, confidence = 0.95): NormaliserMatch => ({ i: 0, key, confidence, reason: "same_fact" });
const guard = (label: string, key: string, options = ["Yes", "No"], confidence = 0.95) => {
  const result = guardQuestionNormaliser({ matches: [match(key, confidence)] },
    { employer: "Brindlewood Robotics", questions: [{ i: 0, label, control: "choice", options }] });
  return "matches" in result ? result.matches[0].key : "rejected";
};

describe("question normaliser", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps a confident same-fact match", () => {
    expect(guard("Are you legally permitted to work in the US?", "work_authorized_us")).toBe("work_authorized_us");
    expect(guard("Are you at least 18?", "age_18_or_over", ["Yes", "No", "Prefer not to say"])).toBe("age_18_or_over");
  });

  it("forces none for another country, the employer, self-identification, low confidence and unfit options", () => {
    expect(guard("Are you legally permitted to work in Canada?", "work_authorized_us")).toBe("none");
    expect(guard("Would you relocate to the Brindlewood office?", "willing_to_relocate")).toBe("none");
    expect(guard("Are you a disabled veteran?", "us_person_export_control")).toBe("none");
    expect(guard("Are you at least 18?", "age_18_or_over", ["Yes", "No"], 0.89)).toBe("none");
    expect(guard("Are you at least 18?", "age_18_or_over", ["Yes", "Yes, with consent", "No"])).toBe("none");
    expect(guard("Are you at least 18?", "age_18_or_over", ["Yes", "Not sure"])).toBe("none");
  });

  it("parses strictly and never sends the employer's name", () => {
    expect(parseQuestionNormaliser('{"matches":[{"i":0,"key":"none","confidence":1,"reason":"unsure","answer":"Yes"}]}')).toHaveProperty("error");
    expect(buildQuestionNormaliserUserText({ employer: "Brindlewood Robotics", questions: [] })).not.toContain("Brindlewood");
  });

  it("answers a confirmed wording only from the candidate's own approved declaration", () => {
    const fact = (reviewState: string) => ({ question: "Are you 18 years of age or older?", answer: "Yes", reviewState }) as CandidateApplicationFact;
    const aliases = [{ question: "Have you reached the age of 18?", declarationKey: "age_18_or_over" }];
    expect(withQuestionAliases([fact("approved")], aliases)).toContainEqual(expect.objectContaining({ question: aliases[0].question, answer: "Yes" }));
    expect(withQuestionAliases([fact("proposed")], aliases)).toHaveLength(1);
    expect(withQuestionAliases([], aliases)).toHaveLength(0);
    const own = { question: "Have you reached the age of 18?", answer: "No", reviewState: "approved" } as CandidateApplicationFact;
    expect(withQuestionAliases([fact("approved"), own], aliases)).toHaveLength(2);
  });

  it("asks only about wordings nobody has seen and proposes one alias per match", async () => {
    db.queryOne.mockResolvedValue({ company: "Brindlewood Robotics", result: {
      missingQuestions: ["Are you at least 18 years of age?", "Have you reached the age of 18?", "Already asked before?"],
      missingQuestionChoices: [{ question: "Have you reached the age of 18?", choices: ["Yes", "No"] }] } });
    db.query.mockResolvedValue([{ question: "Already asked before?" }]);
    run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run", output: { matches: [match("age_18_or_over")] } });
    await runQuestionNormaliser(source);
    expect(run.mock.calls[0][0].input.questions).toEqual([{ i: 0, label: "Have you reached the age of 18?", control: "choice", options: ["Yes", "No"] }]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ kind: "question_alias",
      payload: { question: "Have you reached the age of 18?", declarationKey: "age_18_or_over" } });
  });

  it("writes no suggestion in shadow mode", async () => {
    db.queryOne.mockResolvedValue({ company: null, result: { missingQuestions: ["Have you reached the age of 18?"] } });
    db.query.mockResolvedValue([]);
    run.mockResolvedValue({ mode: "shadow", outcome: "ok", runId: "run", output: { matches: [match("age_18_or_over")] } });
    await runQuestionNormaliser(source);
    expect(record).not.toHaveBeenCalled();
  });
});
