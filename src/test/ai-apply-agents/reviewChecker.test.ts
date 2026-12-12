import { describe, expect, it } from "vitest";
import {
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
