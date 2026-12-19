import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PreviousPortalQuestion, PreviousPortalQuestions } from "@/components/candidates/PreviousPortalQuestions";

type Item = ComponentProps<typeof PreviousPortalQuestion>["item"];
function renderRow(item: Partial<Item> = {}) {
  return renderToStaticMarkup(createElement(PreviousPortalQuestion, {
    item: { id: "old-1", candidateId: "c1", candidateName: "Example Candidate",
      question: "Are you 18 or older?", jobTitle: "Drafter", detectedAt: "2026-12-18T11:35:00Z", ...item },
    styles: {}, onSaved: () => undefined,
  }));
}

it("shows no empty panel before any history is returned", () => {
  expect(renderToStaticMarkup(createElement(PreviousPortalQuestions, { styles: {}, activeTickets: [] }))).toBe("");
});

it("shows the old question, candidate and job with a candidate-only approval", () => {
  const html = renderRow({ isAnswered: true });
  expect(html).toContain("Example Candidate");
  expect(html).toContain("Drafter");
  expect(html).toContain("Are you 18 or older?");
  expect(html).toContain("Previously filled");
  expect(html).toContain("Save and approve for Example Candidate");
  expect(html).toContain('aria-label="Value type"');
  expect(html).not.toContain("Reuse this answer for all candidates");
  expect(html).not.toContain("application-queue");
});

it("offers only exact choices and labels the shared answer for staff review", () => {
  const html = renderRow({ choices: ["Yes", "No"], reusableAnswer: { answer: "Yes", valueType: "option" } });
  expect(html).toContain('value="Yes" selected=""');
  expect(html).toContain("Verify it for this candidate");
  expect(html).not.toContain('aria-label="Value type"');
  expect(html).not.toContain("<textarea");
});

it.each([
  { choices: ["Yes", "No"], ambiguousChoices: ["Yes"] },
  { choices: ["Yes", "Yes"] },
  { choices: ["Agree", "Disagree"] },
])("never defaults to an ambiguous or unavailable option", choices => {
  const html = renderRow({ ...choices, reusableAnswer: { answer: "Yes", valueType: "option" } });
  expect(html).not.toContain("Shared answer loaded");
  expect(html).toMatch(/<button type="submit" disabled/);
});

it("retains a false boolean without displaying it as a numeric value", () => {
  const html = renderRow({ reusableAnswer: { answer: false, valueType: "boolean" } });
  expect(html).toContain('value="false" selected=""');
  expect(html).toContain("Verify it for this candidate");
});

it("preserves zero as a whole-number prefill", () => {
  const html = renderRow({ question: "How many certifications do you have?", jobTitle: null,
    reusableAnswer: { answer: 0, valueType: "integer" } });
  expect(html).toContain('type="number"');
  expect(html).toContain('value="0"');
  expect(html).toContain('step="1"');
});
