import { describe, expect, it } from "vitest";
import { aiApplyAnswerMatcherRequest } from "@/lib/aiApplyAnswerMatcher";

describe("answer matcher reuse request", () => {
  it("binds to the current run and always keeps reuse candidate-scoped", () => {
    expect(aiApplyAnswerMatcherRequest({
      question: "Can you work evenings?", answer: "Yes", valueKind: "option",
      runId: "30000000-0000-4000-8000-000000000001", suggestionId: "50000000-0000-4000-8000-000000000001",
    })).toEqual({
      question: "Can you work evenings?", valueType: "option", answer: "Yes",
      runId: "30000000-0000-4000-8000-000000000001", applyGlobally: false,
      answerMatchSuggestionId: "50000000-0000-4000-8000-000000000001",
    });
  });
});
