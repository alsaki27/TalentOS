import { expect, it } from "vitest";
import { layoutAgreement } from "@/lib/contractAgreementLayout";
import { CANDIDATE_AGREEMENT_TEXT } from "@/lib/candidatePortalAgreement";

const words = (value: string) =>
  value
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, "");

it("prints every character of the standard agreement, in order", () => {
  const { title, body } = layoutAgreement([{ text: CANDIDATE_AGREEMENT_TEXT }]);
  expect(words(`${title}${body}`)).toBe(words(CANDIDATE_AGREEMENT_TEXT));
  expect(title).toContain("PLACEMENT SERVICE AGREEMENT");
  expect(body).toContain("<h2>1. Purpose of Agreement</h2>");
  expect(body).toContain("<h2>20. Attorney’s Fees and Costs</h2>");
  expect(body).toContain("<h3>5.1 Total Placement Fee</h3>");
  expect(body).toContain('<div class="clause"><span>a.</span>');
  expect(body).toContain("re-enrollment deposit");
  expect(body).not.toMatch(/re-\s+enrollment/);
});

it("keeps bold text, short lines and markup-like input as written", () => {
  const { title, body } = layoutAgreement([
    { text: "1. Terms\nThe fee is " },
    { text: "due now", bold: true },
    { text: ".\n\nAcme Ltd\n1 Main St\n<b>not markup</b>" },
  ]);
  expect(title).toBeNull();
  expect(body).toBe(
    "<h2>1. Terms</h2><p>The fee is <strong>due now</strong>.</p><p>Acme Ltd</p><p>1 Main St</p><p>&lt;b&gt;not markup&lt;/b&gt;</p>",
  );
});
