import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DeclarationSet } from "@/components/candidates/DeclarationsNeeded";

const item = { candidateId: "c1", candidateName: "Avery Sample", openTickets: 3, needed: [
  { key: "sponsorship_now_us", question: "Do you currently require visa sponsorship to work in the United States?", type: "yes_no" as const, waitingTickets: 2, hasDraft: false },
  { key: "earliest_start_date", question: "What is your earliest start date?", type: "date" as const, waitingTickets: 0, hasDraft: false },
  { key: "willing_to_relocate", question: "Are you willing to relocate?", type: "yes_no" as const, waitingTickets: 1, hasDraft: true },
] };

it("asks each declaration with nothing filled in and shows what is waiting", () => {
  const html = renderToStaticMarkup(createElement(DeclarationSet, { item, styles: {}, onSaved: () => {} }));
  expect(html).toContain("(2 tickets waiting)");
  expect(html).toContain('<option value="" selected="">Not answered yet</option>');
  expect(html).not.toMatch(/<option value="(Yes|No)" selected/);
  expect(html).toContain('type="date" value=""');
  expect(html).toContain("Review it on the profile.");
  // The draft question offers no control, so only the two others are asked.
  expect(html.match(/<select/g)).toHaveLength(1);
});
