import { describe, expect, it } from "vitest";
import { buildAnswerMatcherUserText, guardAnswerMatches, parseAnswerMatcherOutput, answerMatcherInputHash, type AnswerMatcherInput, type AnswerMatcherOutput } from "@/lib/ai/ai-apply-agents/answerMatcher";

const input: AnswerMatcherInput = {
  questions: [{ question: "Can you work evenings?", options: ["Yes", "No"] }],
  facts: [{ id: "fact-evening", question: "Available for evening shifts", revision: 2, valueKind: "boolean", value: true }],
  globalAnswers: [{ id: "global-1", question: "Do you accept the company privacy policy?", valueKind: "boolean" }],
};

function output(match: Partial<AnswerMatcherOutput["matches"][number]>): AnswerMatcherOutput {
  return { matches: [{ question: input.questions[0].question, factId: "fact-evening", globalAnswerId: null,
    sameMeaning: true, confidence: 0.98, reason: "Both ask about evening shift availability.", ...match }] };
}

describe("answer matcher code guard", () => {
  it.each([
    ["Do you need immigration related support or sponsorship including OPT?", "Will you need sponsorship?"],
    ["Have you previously worked for Verisign?", "Have you previously worked for Example?"],
    ["Do you currently have a relative employed with Verisign?", "Do you have relatives employed by Example?"],
    ["Please identify your U.S. veteran status", "Are you a protected veteran?"],
    ["Do you currently live within 70 miles of Reston, Virginia?", "Location (City)"],
    ["I acknowledge that all information provided is accurate and true.", "Information correct?"],
  ])("keeps a different declaration out of a mixed batch without losing valid matches for %s", (question, source) => {
    const mixed = { ...input, questions: [...input.questions, { question }],
      facts: [...input.facts, { ...input.facts[0], id: "other", question: source }] };
    const matches = [...output({}).matches, ...output({ question, factId: "other", confidence: 1 }).matches];
    expect(guardAnswerMatches({ matches }, mixed)).toMatchObject({ matches: [
      { factId: "fact-evening", sameMeaning: true }, { factId: null, sameMeaning: false },
    ] });
  });

  it("keeps the good results when the model rewords, repeats or drops a question", () => {
    const names = ["Preferred shift?", "Tools used?", "Notice given?"];
    const mixed = { ...input, questions: [...input.questions, ...names.map(question => ({ question }))] };
    const good = output({}).matches[0], open = { ...good, sameMeaning: false, factId: null };
    const result = guardAnswerMatches({ matches: [good, { ...good, question: "Which shift?" },
      { ...open, question: names[1] }, { ...good, question: names[1] }] }, mixed);
    expect(result).toMatchObject({ matches: [
      { question: input.questions[0].question, factId: "fact-evening", sameMeaning: true },
      ...names.map(question => ({ question, factId: null, sameMeaning: false, confidence: 0 })),
    ] });
    expect(guardAnswerMatches({ matches: [] }, input)).toMatchObject({ matches: [{ factId: null, sameMeaning: false }] });
  });

  it("can still suggest an explicitly approved answer to the same employer question", () => {
    const question = "Have you previously worked for Verisign?";
    const same = { ...input, questions: [{ question }], facts: [{ ...input.facts[0], question }] };
    expect(guardAnswerMatches(output({ question }), same)).toMatchObject({ matches: [{ sameMeaning: true }] });
  });

  it("gives the model only references and redacted questions, keeping values for local guards", () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const text = buildAnswerMatcherUserText({ ...input,
      facts: [{ id, question: "Contact example@invalid.test", revision: 2, valueKind: "text", value: "Private Candidate" }],
      questions: [{ question: "Call 555-222-0100", options: ["https://private.test/path", "No"] }],
    });
    expect(text).not.toMatch(/Private Candidate|invalid.test|555-222|private.test/);
    expect(JSON.parse(text).facts).toEqual([{ id, question: "Contact [redacted email]", valueKind: "text" }]);
    expect(JSON.parse(text).questions[0].options[1]).toBe("No");
  });

  it.each([
    "What is your full name?",
    "Are you legally authorized to work in the United States?",
    "Do you require visa sponsorship?",
    "What is your gender identity?",
    "Do you have a disability?",
    "What is your expected salary?",
  ])("refuses a global answer for a sensitive candidate question even at confidence 1: %s", (question) => {
    const personalInput: AnswerMatcherInput = { questions: [{ question }], facts: [],
      globalAnswers: [{ id: "global-sensitive", question, valueKind: "text" }] };
    const personalOutput: AnswerMatcherOutput = { matches: [{ question, factId: null,
      globalAnswerId: "global-sensitive", sameMeaning: true, confidence: 1, reason: "Exact question." }] };
    expect(guardAnswerMatches(personalOutput, personalInput)).toEqual({ reject: "global_answer_not_allowed" });
  });

  it("parses only the strict output shape", () => {
    expect(parseAnswerMatcherOutput(JSON.stringify(output({})))).not.toHaveProperty("error");
    expect(parseAnswerMatcherOutput(JSON.stringify({ ...output({}), extra: true }))).toHaveProperty("error");
    expect(parseAnswerMatcherOutput("not-json")).toHaveProperty("error");
  });

  it("computes a stable digest from question and approved-answer revisions", () => {
    expect(answerMatcherInputHash(input)).toBe(answerMatcherInputHash(input));
    expect(answerMatcherInputHash(input)).not.toBe(answerMatcherInputHash({ ...input, facts: [{ ...input.facts[0], revision: 3 }] }));
  });

  it("accepts a known candidate fact with an exact portal option value", () => {
    expect(guardAnswerMatches(output({}), input)).toMatchObject({ matches: [{ factId: "fact-evening" }] });
  });

  it("rejects unknown question and fact ids", () => {
    expect(guardAnswerMatches(output({ factId: "invented" }), input)).toHaveProperty("reject");
    expect(guardAnswerMatches(output({ question: "Other question" }), input)).toHaveProperty("reject");
  });

  it("withholds an incompatible choice without discarding a valid match for another question", () => {
    const question = "What work arrangement do you prefer?";
    const mixed = { ...input, questions: [...input.questions, { question, options: ["Remote", "Onsite"] }],
      facts: [...input.facts, { ...input.facts[0], id: "other", question, valueKind: "text" as const, value: "Hybrid" }] };
    const matches = [...output({}).matches, ...output({ question, factId: "other", confidence: 1 }).matches];
    expect(guardAnswerMatches({ matches }, mixed)).toMatchObject({ matches: [
      { factId: "fact-evening", sameMeaning: true }, { factId: null, sameMeaning: false, confidence: 0 },
    ] });
    expect(guardAnswerMatches({ matches: [matches[0], { ...matches[1], factId: "unknown" }] }, mixed)).toHaveProperty("reject");
  });

  it("never lets a global answer match a candidate-specific question", () => {
    const personalInput: AnswerMatcherInput = {
      questions: [{ question: "What is your full name?" }], facts: [],
      globalAnswers: [{ id: "global-1", question: "What is your full name?", valueKind: "text" }],
    };
    const personalOutput: AnswerMatcherOutput = { matches: [{ question: "What is your full name?", factId: null,
      globalAnswerId: "global-1", sameMeaning: true, confidence: 0.99, reason: "Same topic." }] };
    expect(guardAnswerMatches(personalOutput, personalInput)).toHaveProperty("reject");
  });

  it("rejects ambiguous, low-confidence, or non-semantic matches", () => {
    expect(guardAnswerMatches(output({ factId: "fact-evening", globalAnswerId: "global-1" }), input)).toHaveProperty("reject");
    expect(guardAnswerMatches(output({ confidence: 1.2 }), input)).toHaveProperty("reject");
    expect(guardAnswerMatches(output({ sameMeaning: false }), input)).toHaveProperty("reject");
  });
});
