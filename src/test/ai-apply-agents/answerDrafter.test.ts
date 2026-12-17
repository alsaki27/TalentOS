import { describe, expect, it } from "vitest";
import {
  answerDrafterResponseSchema,
  buildAnswerDrafterInput,
  guardAnswerDraft,
  parseAnswerDraft,
  toAnswerFormPrefill,
  type AnswerDrafterInput,
} from "@/lib/ai/ai-apply-agents/answerDrafter";

const input: AnswerDrafterInput = {
  question: "Which JavaScript frameworks have you used?",
  options: ["React", "Vue", "Angular"],
  resumeSummary: "Built an internal React dashboard used by the recruiting team.",
  approvedFacts: [{ id: "fact-frameworks", question: "Frameworks used", value: "React" }],
  submissionHistory: [{ id: "history-frameworks", answer: "React" }],
};

const output = {
  question: input.question,
  proposedValue: "React",
  valueKind: "option" as const,
  sources: [{ type: "fact" as const, ref: "fact-frameworks", quote: "React" }],
  needsCandidate: false,
  confidence: 0.94,
};

describe("AI Apply answer drafter guards", () => {
  it("accepts a supported proposal with a source quote and an exact reported option", () => {
    expect(guardAnswerDraft(output, input)).toEqual(output);
  });

  it("rejects unsupported source quotations", () => {
    expect(guardAnswerDraft({ ...output, sources: [{ ...output.sources[0], quote: "React and Svelte" }] }, input)).toEqual({ reject: "unsupported_source_quote" });
  });

  it("rejects proposed values outside the reported option set", () => {
    expect(guardAnswerDraft({ ...output, proposedValue: "Svelte" }, input)).toEqual({ reject: "option_not_reported" });
  });

  it("rejects unrelated options even with a valid quoted source", () => {
    expect(guardAnswerDraft({ ...output, proposedValue: "Vue" }, input)).toEqual({ reject: "unsupported_proposed_value" });
  });

  it.each(["15 years", "2.5 years"])("cannot manufacture 5 years from %s by trimming a citation", value => {
    const approvedFacts = [{ ...input.approvedFacts[0], value }];
    expect(guardAnswerDraft({ ...output, proposedValue: "5 years", valueKind: "text",
      sources: [{ ...output.sources[0], quote: "5 years" }] }, { ...input, options: [], approvedFacts }))
      .toEqual({ reject: "unsupported_source_quote" });
  });

  it("rejects citations from a fact label instead of its approved answer", () => {
    expect(guardAnswerDraft({ ...output, sources: [{ ...output.sources[0], quote: "Frameworks used" }] }, input))
      .toEqual({ reject: "unsupported_source_quote" });
  });

  it("requires candidate help for a sensitive declaration even if it resembles a skills question", () => {
    const question = "Do you certify your software experience is accurate?";
    expect(guardAnswerDraft({ ...output, question }, { ...input, question }))
      .toMatchObject({ needsCandidate: true, proposedValue: "", sources: [] });
  });

  it("filters private, contact and unrelated values from the drafter context", () => {
    const { approvedFacts } = buildAnswerDrafterInput({ ...input, approvedFacts: [
      ...input.approvedFacts,
      { id: "salary", question: "Salary for software position", value: "$55,000" },
      { id: "contact", question: "School", value: "person@example.test" },
      { id: "private", question: "Profile notes", value: "Internal notes" },
    ] });
    expect(approvedFacts).toEqual(input.approvedFacts);
  });

  it.each([
    "What is your current salary expectation?",
    "Are you legally authorized to work in the United States?",
    "What is your earliest available start date?",
    "Are you willing to relocate?",
    "Please provide your gender identity.",
    "Do you have a disability?",
  ])("forces candidate confirmation for personal question: %s", (question) => {
    const personalInput = { ...input, question, options: [], approvedFacts: [{ id: "personal", question: "approved fact", value: "some draft" }] };
    const personalOutput = { ...output, question, valueKind: "text" as const, proposedValue: "some draft", sources: [{ type: "fact" as const, ref: "personal", quote: "some draft" }], needsCandidate: false };
    expect(guardAnswerDraft(personalOutput, personalInput)).toMatchObject({ needsCandidate: true });
  });

  it("rejects response fields or source types outside the strict contract", () => {
    expect(parseAnswerDraft(JSON.stringify({ ...output, surprising: true }))).toEqual({ error: "invalid_shape" });
    expect(parseAnswerDraft(JSON.stringify({ ...output, sources: [{ ...output.sources[0], type: "web" }] }))).toEqual({ error: "invalid_shape" });
  });

  it("exposes a strict JSON schema with no unrecognized properties", () => {
    expect(answerDrafterResponseSchema).toMatchObject({ type: "object", additionalProperties: false });
  });

  it("provides a safe AE form prefill with its evidence and candidate confirmation flag", () => {
    expect(toAnswerFormPrefill({ ...output, needsCandidate: true })).toEqual({
      answer: "", needsCandidate: true, sources: [],
    });
  });

  it("strips all proposed values and citations for an unverified personal answer", () => {
    const personalInput = { ...input, question: "What is your current salary expectation?", options: [],
      approvedFacts: [{ id: "salary", question: "Salary preference", value: "USD 90,000" }] };
    const personalOutput = { ...output, question: personalInput.question, proposedValue: "USD 90,000",
      valueKind: "text" as const, sources: [{ type: "fact" as const, ref: "salary", quote: "USD 90,000" }], needsCandidate: false };
    expect(guardAnswerDraft(personalOutput, personalInput)).toMatchObject({ proposedValue: "", sources: [], needsCandidate: true });
  });

  it("redacts contact details from resume context before sending it to the model", () => {
    const bounded = buildAnswerDrafterInput({
      ...input,
      resumeSummary: "Contact: candidate@example.invalid, 555-222-0100, https://example.invalid/profile",
    });
    expect(bounded.resumeSummary).not.toContain("candidate@example.invalid");
    expect(bounded.resumeSummary).not.toContain("555-222-0100");
    expect(bounded.resumeSummary).not.toContain("https://example.invalid");
  });
});
