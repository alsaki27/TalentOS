import { describe, expect, it } from "vitest";
import { aiApplyTicketAnswerRequest } from "@/lib/aiApplyTicketAnswerRequest";

describe("AI Apply ticket answer request", () => {
  it.each(["NA", "N/A", "Not applicable"])("keeps %s literal as text and as an option", answer => {
    const input = { question: "Which software did you use?", valueType: "text" as const,
      answer, applyGlobally: false };
    expect(aiApplyTicketAnswerRequest(input, false)).toEqual(input);
    expect(aiApplyTicketAnswerRequest({ ...input, runId: "run" }, true)).toEqual({
      ...input, valueType: "option", runId: "run",
    });
  });
  it("defaults the request to candidate-scoped reuse", () => {
    expect(aiApplyTicketAnswerRequest({ question: "Preferred shift", valueType: "text", answer: "Morning", applyGlobally: false }, false))
      .toEqual({ question: "Preferred shift", valueType: "text", answer: "Morning", applyGlobally: false });
  });

  it("passes the explicit global-reuse choice for a candidate-independent answer", () => {
    expect(aiApplyTicketAnswerRequest({ question: "How did you hear about this role?", valueType: "option", answer: "Company careers page",
      applyGlobally: true }, false)).toEqual({ question: "How did you hear about this role?", valueType: "option",
      answer: "Company careers page", applyGlobally: true });
  });

  it("keeps portal-option answers bound to the observed run and scope choice", () => {
    expect(aiApplyTicketAnswerRequest({ question: "Preferred shift", valueType: "option", answer: "Morning", runId: "run-1",
      applyGlobally: true }, true)).toEqual({ question: "Preferred shift", valueType: "option", answer: "Morning", runId: "run-1",
      applyGlobally: true });
  });

  it("requires a run ID before submitting observed portal choices", () => {
    expect(() => aiApplyTicketAnswerRequest({ question: "Preferred shift", valueType: "option", answer: "Morning", applyGlobally: false }, true))
      .toThrow(/current run is required/i);
  });
});
