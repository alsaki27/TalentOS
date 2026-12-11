import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AiApplyTicketAnswer } from "@/components/candidates/AiApplyTicketAnswer";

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
