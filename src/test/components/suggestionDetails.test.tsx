import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SuggestionDetails } from "@/components/candidates/SuggestionDetails";

const show = (kind: string, payload: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SuggestionDetails, { suggestion: { id: "s1", kind, payload } })).split("<details>")[0];

it("shows a drafted answer with its evidence in words", () => {
  const html = show("answer_draft", { question: "Years with AutoCAD?", proposedValue: "4", needsCandidate: true,
    sources: [{ type: "resume", ref: "r1", quote: "AutoCAD, 2021 to 2025" }] });
  expect(html).toContain("Suggested answer: 4");
  expect(html).toContain("From the résumé: “AutoCAD, 2021 to 2025”");
  expect(html).toContain("Confirm this with the candidate first.");
});

it("lists only what needs a check, and falls back to plain fields", () => {
  const html = show("review_check", { checks: [{ status: "ok", displayedLabel: "Email" }, { status: "missing", displayedLabel: "Degree", note: "Not on the form" }] });
  expect(html).toContain("Degree: Not on the form");
  expect(html).not.toContain("Email");
  expect(show("blocker_triage", { next_step: "retry", nested: {} })).toContain("next step: ");
});
