import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AiApplyTicketAnswer, visibleDecisionTickets } from "@/components/candidates/AiApplyTicketAnswer";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";

const reuseLabel = "Reuse this answer for all candidates";
const ageQuestion = "Are you at least 18 years old?";
const ageOption = { question: ageQuestion, valueType: "option" as const, answer: "Yes" };

type TicketOverrides = Partial<ComponentProps<typeof AiApplyTicketAnswer>>;

function renderSharedAnswer(overrides: TicketOverrides = {}) {
  return renderToStaticMarkup(createElement(AiApplyTicketAnswer, {
    candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: ageQuestion,
    initialCandidateId: "candidate-1", initialQuestions: [ageQuestion], initialRunId: "run-1",
    initialMissingQuestionChoices: [{ question: ageQuestion, choices: ["Yes", "No"] }],
    initialReusableAnswers: [ageOption], initialCanApplyGlobally: true, ...overrides,
  }));
}

it("shows compensation range and period guidance for the employer's actual prompt", () => {
  const question = "What is your ideal compensation? Please state whether the figure is hourly or annual.";
  const markup = renderSharedAnswer({requestedQuestion:question,initialQuestions:[question],initialMissingQuestionChoices:[],initialReusableAnswers:[]});
  expect(markup).toContain("Choose Text to keep a range and its period together.");
  expect(markup).toContain('aria-label="Answer"');
});

it("prefills an exact age option for review without preselecting all-candidate reuse", () => {
  const html = renderSharedAnswer();
  expect(html).toContain("Shared answer loaded. Verify it for this candidate before approving.");
  expect(html).toContain('value="Yes" selected=""');
  expect(html).toContain("Save and approve");
  expect(html).toContain("This answer may vary by candidate.");
  expect(html).toContain(reuseLabel);
  expect(html).not.toContain('checked=""');
});

it.each(["NA", "N/A", "Not applicable"])("displays a previous private %s without selecting or saving it", answer => {
  const question = "Which software did you use?";
  const html = renderSharedAnswer({
    requestedQuestion: question, initialQuestions: [question],
    initialMissingQuestionChoices: [{ question, choices: ["NA", "N/A", "Not applicable"] }],
    initialReusableAnswers: [{ question, answer, source: "candidate", valueType: "option" }],
  });
  expect(html).toContain("Previously approved for this candidate");
  expect(html).toContain("<p>" + answer + "</p>");
  expect(html).toContain("Load for review");
  expect(html).not.toContain("Shared answer loaded.");
  expect(html).not.toContain('checked=""');
  for (const value of ["NA", "N/A", "Not applicable"]) {
    expect(html).toContain('<option value="' + value + '">' + value + '</option>');
  }
  expect(html).toMatch(/<button type="submit"[^>]*disabled="">Save and approve/);
});

it("preserves a shared boolean false for review without granting sharing permission", () => {
  const html = renderSharedAnswer({
    initialCanApplyGlobally: false, initialMissingQuestionChoices: [],
    initialReusableAnswers: [{ question: ageQuestion, valueType: "boolean", answer: false }],
  });
  expect(html).toContain('value="false" selected=""');
  expect(html).toContain("Shared answer loaded.");
  expect(html).not.toContain(reuseLabel);
});

const skipSharedCases: Array<[string, TicketOverrides]> = [
  ["different candidate", { initialCandidateId: "candidate-2" }],
  ["missing run", { initialRunId: null }],
  ["non-pending question", { initialQuestions: ["Current location"] }],
  ["similar question", { initialReusableAnswers: [{ ...ageOption, question: "Are you at least 21 years old?" }] }],
  ["ambiguous shared answer", { initialReusableAnswers: [ageOption, { ...ageOption, answer: "No" }] }],
  ["unavailable choice", { initialReusableAnswers: [{ ...ageOption, answer: "Other" }] }],
  ["ambiguous choice", { initialMissingQuestionChoices: [{ question: ageQuestion, choices: ["Yes", "Yes", "No"] }] }],
  ["draft", { draftPrefill: { id: "draft-1", question: ageQuestion, valueKind: "option" as const,
    proposedValue: "No", needsCandidate: true, sources: [] } }],
];

it.each(skipSharedCases)("skips the shared prefill for %s", (_, overrides) => {
  const html = renderSharedAnswer(overrides);
  expect(html).not.toContain("Shared answer loaded.");
  expect(html).not.toContain('value="Yes" selected=""');
});

function renderPendingQuestion(question: string, canApplyGlobally?: boolean, choices?: string[]) {
  return renderToStaticMarkup(createElement(AiApplyTicketAnswer, {
    candidateId: "candidate-1", applicationId: "application-1", appNumber: 1, requestedQuestion: question,
    initialCandidateId: "candidate-1", initialQuestions: [question], initialRunId: "run-1",
    initialMissingQuestionChoices: choices ? [{ question, choices }] : [],
    initialCanApplyGlobally: canApplyGlobally,
  }));
}

it.each([
  "Are you 18 years of age or older?",
  "Are you authorized to work in the US?",
  "Do you need visa sponsorship?",
  "What is your preferred interview format?",
  "How many years of experience do you have?",
])("lets authorized staff opt in on %s with an advisory", question => {
  const html = renderPendingQuestion(question, true);
  const checkbox = html.match(/<input [^>]*aria-label="Reuse this answer for all candidates"[^>]*>/)?.[0];
  expect(checkbox).toBeDefined();
  expect(checkbox).not.toMatch(/\b(?:disabled|checked)\b/);
  const helpId = checkbox?.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(helpId).toBeTruthy();
  expect(html).toContain('id="' + helpId + '"');
  expect(html).toContain("This answer may vary by candidate.");
  expect(html).not.toContain("will only save it for this candidate");
});

it("offers the same opt-in on ordinary questions without the personal advisory", () => {
  const html = renderPendingQuestion("What is the standard interview format?", true);
  expect(html).toContain(reuseLabel);
  expect(html).not.toContain("This answer may vary by candidate.");
});

it.each([false, undefined])("keeps reuse private without explicit permission (%s)", flag => {
  const html = renderPendingQuestion("Are you 18 years of age or older?", flag);
  expect(html).not.toContain(reuseLabel);
  expect(html).not.toContain("This answer may vary by candidate.");
  expect(html).toContain("Save and approve");
});

it("keeps portal choices exact with the optional all-candidate checkbox", () => {
  const html = renderPendingQuestion("Are you 18 years of age or older?", true, ["Yes", "No"]);
  expect(html).toContain('aria-label="Answer"');
  expect(html).toContain('value="Yes">Yes</option>');
  expect(html).toContain('value="No">No</option>');
  expect(html).toContain(reuseLabel);
  expect(html).not.toContain('aria-label="Value type"');
});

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

const decision={question:"Preferred shift",primary:true,source:"candidate_attested" as const,expiresAt:"2027-02-14T00:00:00Z",
  affected:[9100,9101],separate:[9102]};
it("renders scoped choices, affected tickets and source without sharing or emailing",()=>{
  const html=renderSharedAnswer({initialDecisions:[decision],initialQuestions:[decision.question],requestedQuestion:decision.question,
    initialMissingQuestionChoices:[{question:decision.question,choices:["Day","Night"]}]});
  for(const label of ["Day","Night","A#9100, A#9101","A#9102","Candidate statement","2027-02-14","Draft a question","No message"])
    expect(html).toContain(label);
  expect(html).not.toContain(reuseLabel);
  expect(html).not.toContain("mailto:");
});

it("shows one copy of a common decision and preserves the original worker index on unrelated questions",()=>{
  const other={...decision,primary:false};
  expect(visibleDecisionTickets([
    {questions:[decision.question],decisions:[decision],questionIndices:[0]},
    {questions:[decision.question],decisions:[other],questionIndices:[1]},
    {questions:[decision.question,"Other"],decisions:[other],questionIndices:[3,9]},
    {questions:[],decisions:[],questionIndices:[]},
  ]).map(t=>[t.questions,t.questionIndices])).toEqual([[[decision.question],[0]],[["Other"],[9]],[[],[]]]);
});

it("does not render another candidate's initial answer data even before hydration",()=>{
  const html=renderSharedAnswer({initialCandidateId:"other",initialDecisions:[{...decision,question:ageQuestion}]});
  expect(html).not.toContain("9100");
  expect(html).not.toContain(ageQuestion);
  expect(html).not.toContain("Save and approve");
});
