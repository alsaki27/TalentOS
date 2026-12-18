import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AiApplyTicketAnswer } from "@/components/candidates/AiApplyTicketAnswer";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";

it("gives each answer panel a unique accessible heading id", () => {
  const html = renderToStaticMarkup(createElement("main", null,
    createElement(AiApplyTicketAnswer, {
      candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: null,
    }),
    createElement(AiApplyTicketAnswer, {
      candidateId: "candidate-2", applicationId: "application-2", appNumber: 2, requestedQuestion: null,
    }),
  ));
  const headingIds = [...html.matchAll(/<h3 id="([^"]+)"/g)].map(match => match[1]);
  const labelledByIds = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map(match => match[1]);

  expect(headingIds).toHaveLength(2);
  expect(new Set(headingIds).size).toBe(2);
  expect(labelledByIds).toEqual(headingIds);
});

it("renders batched ticket questions without the initial loading state", () => {
  const props = {
    candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: null,
    initialCandidateId: "candidate-1", initialQuestions: ["Are you authorized to work in the US?"],
    initialRunId: "run-1", initialMissingQuestionChoices: [],
  };
  const html = renderToStaticMarkup(createElement(AiApplyTicketAnswer, {
    ...props, initialCanApplyGlobally: true,
  }));

  expect(html).toContain("Are you authorized to work in the US?");
  expect(html).not.toContain("Loading questions…");
});

it("offers a request to draft a candidate question for a current worker result", () => {
  const html = renderToStaticMarkup(createElement(AiApplyTicketAnswer, {
    candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: null,
    initialCandidateId: "candidate-1", initialQuestions: ["Are you authorized to work in the US?"],
    initialRunId: "run-1", initialMissingQuestionChoices: [],
  }));
  expect(html).toContain("Draft a question for the candidate");
  expect(html).toContain("Are you authorized to work in the US?");
});

it("renders the one-click approved-answer reuse action only for the matching current question", () => {
  const match: AiApplyAnswerMatchSuggestion = {
    question: "Can you work evenings?", answer: "Yes", valueKind: "option", sourceQuestion: "Available evenings",
    sourceType: "candidate_fact", confidence: 0.99, runId: "matcher-run-1", workerRunId: "run-1",
    questionIndex: 0, sourceId: "fact-1", suggestionId: "suggestion-1",
  };
  const html = renderToStaticMarkup(createElement(AiApplyTicketAnswer, {
    candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: null,
    initialCandidateId: "candidate-1", initialQuestions: [match.question], initialRunId: "run-1",
    initialMissingQuestionChoices: [{ question: match.question, choices: ["Yes", "No"] }],
    initialAnswerMatches: [match],
  }));
  expect(html).toContain("Reuse approved answer");
  expect(html).toContain("this candidate’s approved facts");
  expect(html).toContain("Approved answer match");
});
