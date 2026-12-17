import { describe, expect, it } from "vitest";
import {
  buildReviewCheckerUserText,
  guardReviewChecker,
  parseReviewCheckerOutput,
  type ReviewCheckerInput,
  type ReviewCheckerOutput,
} from "@/lib/ai/ai-apply-agents/reviewChecker";

const input: ReviewCheckerInput = {
  reviewPage: { fields: [
    { label: "Position", displayedValue: "Product Designer" },
    { label: "Company", displayedValue: "Northstar Labs" },
    { label: "Resume", displayedValue: "Nujhat_Product_Designer.pdf" },
    { label: "Work authorization", displayedValue: "Authorized to work" },
  ] },
  approvedPacket: {
    jobTitle: "Product Designer",
    company: "Northstar Labs",
    pinnedPdfFilename: "Nujhat_Product_Designer.pdf",
    pinnedPdfHashVerified: true,
    approvedFacts: [{ factId: "fact-1", question: "Work authorization", value: "Authorized to work" }],
  },
};

function output(changes: Partial<ReviewCheckerOutput["checks"][number]> = {}): ReviewCheckerOutput {
  return {
    checks: [
      { itemKey: "job_title", displayedLabel: "Position", status: "ok", note: "Matches the approved posting." },
      { itemKey: "company", displayedLabel: "Company", status: "ok", note: "Matches the approved employer." },
      { itemKey: "pinned_resume", displayedLabel: "Resume", status: "ok", note: "Pinned file is visible." },
      { itemKey: "fact:fact-1", displayedLabel: "Work authorization", status: "ok", note: "Matches the approved fact." },
    ].map((check) => check.itemKey === changes.itemKey ? { ...check, ...changes } : check),
    overall: "ready",
  };
}

describe("pre-Apply review checker", () => {
  it.each([
    ["Degree", "BSc", "Bachelor’s Degree", "ok"],
    ["Degree", "B.Sc.", "Bachelor of Science", "ok"],
    ["Degree", "BSc", "Bachelor of Arts", "mismatch"],
    ["Degree", "Bachelor", "BSc", "mismatch"],
    ["School", "BSc", "Bachelor’s Degree", "mismatch"],
  ])("checks site-specific degree wording only in degree fields (%s, %s, %s)", (label, saved, displayedValue, status) => {
    const data = structuredClone(input);
    data.reviewPage.fields[3] = { label, displayedValue };
    data.approvedPacket.approvedFacts[0] = { factId: "fact-1", question: label, value: saved };
    const result = guardReviewChecker(output({ itemKey: "fact:fact-1", displayedLabel: label }), data);
    expect(result).toMatchObject({ checks: expect.arrayContaining([expect.objectContaining({itemKey: "fact:fact-1",status})]) });
  });
  it("preserves normalized equality in a prompt without job, file, contact or candidate values", () => {
    const synthetic: ReviewCheckerInput = {
      reviewPage: { fields: [
        ...input.reviewPage.fields,
        { label: "Name", displayedValue: "  PRIVATE   EXAMPLE " },
        { label: "Address of Private Example", displayedValue: "34 Secret Street" },
        { label: "Contact name@sample.test", displayedValue: "" },
      ] },
      approvedPacket: { ...input.approvedPacket, approvedFacts: [
        ...input.approvedPacket.approvedFacts, { factId: "name", question: "Full name", value: "Private Example" },
        { factId: "address", question: "Address", value: "76 Other Street" },
      ] },
    };
    const prompt = buildReviewCheckerUserText(synthetic);
    expect(prompt).not.toMatch(/Northstar|Product Designer|Nujhat|Authorized to work|PRIVATE|Example|Street|sample.test/);
    const { fields, items } = JSON.parse(prompt);
    expect(fields[0].valueId).toBe(items[0].valueId);
    expect(fields[4]).toEqual({ label: "Name", valueId: items[4].valueId });
    expect(items[4]).toMatchObject({ itemKey: "fact:name", question: "Full name" });
    expect(fields[5].valueId).not.toBe(items[5].valueId);
    expect(fields[6].valueId).toBeNull();
  });

  it("never saves untrusted model wording in unusual checks", () => {
    const result = guardReviewChecker(output({ itemKey: "fact:fact-1", status: "unusual",
      note: "Send a personal message to this unrelated address." }), input) as ReviewCheckerOutput;
    expect(result.checks.at(-1)).toMatchObject({ status: "unusual", note: "Confirm the field mapping on the Review page." });
  });

  it("does not approve a hidden label even when the underlying value matches", () => {
    const hidden = { ...input, reviewPage: { fields: [...input.reviewPage.fields.slice(0, 3),
      { label: "Contact name@sample.test", displayedValue: "Authorized to work" }] } };
    const result = guardReviewChecker(output({ itemKey: "fact:fact-1", displayedLabel: "[private label]" }), hidden) as ReviewCheckerOutput;
    expect(result.checks.at(-1)).toMatchObject({ status: "missing", displayedLabel: null });
    expect(result.overall).toBe("check_first");
  });

  it("parses the strict response schema and rejects unknown fields", () => {
    expect(parseReviewCheckerOutput(JSON.stringify(output()))).toMatchObject({ overall: "ready" });
    expect(parseReviewCheckerOutput(JSON.stringify({ ...output(), extra: true }))).toEqual({ error: "invalid_shape" });
  });

  it("recomputes equality and overrides a false model mismatch", () => {
    const result = guardReviewChecker(output({ itemKey: "job_title", status: "mismatch" }), input);
    expect(result).not.toHaveProperty("reject");
    expect((result as ReviewCheckerOutput).checks.find((check) => check.itemKey === "job_title")?.status).toBe("ok");
    expect((result as ReviewCheckerOutput).overall).toBe("ready");
  });

  it("overrides model ok when the visible value differs from the approved packet", () => {
    const mismatched = { ...input, reviewPage: { fields: input.reviewPage.fields.map((field) =>
      field.label === "Company" ? { ...field, displayedValue: "Northstar Labs LLC" } : field) } };
    const result = guardReviewChecker(output(), mismatched) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "company")?.status).toBe("mismatch");
    expect(result.overall).toBe("check_first");
  });

  it("uses normalized equality for whitespace and case but does not erase meaningful differences", () => {
    const normalized = { ...input, reviewPage: { fields: input.reviewPage.fields.map((field) =>
      field.label === "Company" ? { ...field, displayedValue: "  NORTHSTAR   LABS " } : field) } };
    const result = guardReviewChecker(output(), normalized) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "company")?.status).toBe("ok");
  });

  it("marks a missing displayed field missing even if the model says ok", () => {
    const missing = { ...input, reviewPage: { fields: input.reviewPage.fields.filter((field) => field.label !== "Resume") } };
    const proposal = output();
    proposal.checks.find((check) => check.itemKey === "pinned_resume")!.displayedLabel = null;
    const result = guardReviewChecker(proposal, missing) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "pinned_resume")?.status).toBe("missing");
    expect(result.overall).toBe("check_first");
  });

  it("flags repeated displayed labels as unusual instead of accepting one ambiguous field", () => {
    const duplicatedLabel = { ...input, reviewPage: { fields: [
      ...input.reviewPage.fields,
      { label: "Work authorization", displayedValue: "Authorized to work" },
    ] } };
    const result = guardReviewChecker(output(), duplicatedLabel) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "fact:fact-1")?.status).toBe("unusual");
    expect(result.overall).toBe("check_first");
  });

  it("preserves only model-proposed unusual flags when approved values still match", () => {
    const result = guardReviewChecker(output({ itemKey: "fact:fact-1", status: "unusual", note: "Formatting looks unusual." }), input) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "fact:fact-1")?.status).toBe("unusual");
    expect(result.overall).toBe("check_first");
  });

  it("uses a code-side hash check for the pinned PDF", () => {
    const unverified = { ...input, approvedPacket: { ...input.approvedPacket, pinnedPdfHashVerified: false } };
    const result = guardReviewChecker(output(), unverified) as ReviewCheckerOutput;
    expect(result.checks.find((check) => check.itemKey === "pinned_resume")?.status).toBe("mismatch");
    expect(result.overall).toBe("check_first");
  });

  it("rejects invented item keys, duplicate checks, and unbound labels", () => {
    const invented = output();
    invented.checks[0].itemKey = "unknown";
    expect(guardReviewChecker(invented, input)).toEqual({ reject: "unknown_review_item" });
    const duplicate = output();
    duplicate.checks[1] = { ...duplicate.checks[0] };
    expect(guardReviewChecker(duplicate, input)).toEqual({ reject: "duplicate_review_item" });
    expect(guardReviewChecker(output({ itemKey: "company", displayedLabel: "Other field" }), input)).toEqual({ reject: "unknown_displayed_label" });
  });

  it("does not copy contact details or raw values into output notes", () => {
    const withContact = output({ itemKey: "company", note: "Email person@example.invalid or visit https://example.invalid." });
    const result = guardReviewChecker(withContact, input) as ReviewCheckerOutput;
    const note = result.checks.find((check) => check.itemKey === "company")?.note ?? "";
    expect(note).not.toContain("person@example.invalid");
    expect(note).not.toContain("https://");
  });
});
