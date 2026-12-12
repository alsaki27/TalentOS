import { describe, expect, it } from "vitest";
import { aiApplyAnswerMatcherRequest, findAiApplyAnswerMatchForSuggestion } from "@/lib/aiApplyAnswerMatcher";

describe("answer matcher reuse request", () => {
  it("binds the worker request and matcher proposal separately, keeping reuse candidate-scoped", () => {
    expect(aiApplyAnswerMatcherRequest({
      question: "Can you work evenings?", answer: "Yes", valueKind: "option",
      runId: "30000000-0000-4000-8000-000000000001", workerRunId: "40000000-0000-4000-8000-000000000001",
      questionIndex: 2, sourceId: "60000000-0000-4000-8000-000000000001", sourceType: "candidate_fact",
      suggestionId: "50000000-0000-4000-8000-000000000001",
    })).toEqual({
      question: "Can you work evenings?", valueType: "option", answer: "Yes",
      runId: "40000000-0000-4000-8000-000000000001", applyGlobally: false,
      answerMatchSuggestionId: "50000000-0000-4000-8000-000000000001",
      answerMatchRunId: "30000000-0000-4000-8000-000000000001",
      answerMatchIndex: 2, answerMatchSourceId: "60000000-0000-4000-8000-000000000001",
      answerMatchSourceType: "candidate_fact",
    });
  });

  it("resolves an accepted desk suggestion only from its own ticket and current match", () => {
    const match = { question: "Can you work evenings?", answer: "Yes" as const, valueKind: "option" as const,
      sourceQuestion: "Evening availability", sourceType: "candidate_fact" as const, confidence: 0.98,
      runId: "30000000-0000-4000-8000-000000000001", workerRunId: "40000000-0000-4000-8000-000000000001",
      questionIndex: 2, sourceId: "60000000-0000-4000-8000-000000000001",
      suggestionId: "50000000-0000-4000-8000-000000000001" };
    const tickets = [
      { application_id: "60000000-0000-4000-8000-000000000001", answerMatches: [match] },
      { application_id: "60000000-0000-4000-8000-000000000002", answerMatches: [{ ...match,
        answer: "No" as const, suggestionId: "50000000-0000-4000-8000-000000000002" }] },
    ];
    expect(findAiApplyAnswerMatchForSuggestion(tickets, tickets[0].application_id, match.suggestionId)).toEqual(match);
    expect(findAiApplyAnswerMatchForSuggestion(tickets, tickets[1].application_id, match.suggestionId)).toBeNull();
    expect(findAiApplyAnswerMatchForSuggestion(tickets, tickets[0].application_id, "70000000-0000-4000-8000-000000000001")).toBeNull();
    expect(findAiApplyAnswerMatchForSuggestion([...tickets, {
      application_id: "60000000-0000-4000-8000-000000000003", answerMatches: [match],
    }], tickets[0].application_id, match.suggestionId)).toBeNull();
  });
});
