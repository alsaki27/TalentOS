import { describe, expect, it } from "vitest";
import { guardReceiptMatch, parseReceiptMatch, type ReceiptMatcherInput, type ReceiptMatcherOutput } from "@/lib/ai/ai-apply-agents/receiptMatcher";

const receiptInput: ReceiptMatcherInput = {
  senderDomain: "notifications.greenhouse.io",
  subject: "Application received: Senior Analyst at Northstar Labs",
  bodyText: "We received your application for Senior Analyst at Northstar Labs. You applied through greenhouse.io.",
  receivedAt: "2026-12-10T15:30:00.000Z",
  applications: [
    { applicationId: "app-target", company: "Northstar Labs", jobTitle: "Senior Analyst", portalOrigin: "https://boards.greenhouse.io", reviewReachedAt: "2026-12-10T15:00:00.000Z", applyClickedAt: "2026-12-10T15:10:00.000Z" },
    { applicationId: "app-other", company: "Northstar Labs", jobTitle: "Data Engineer", portalOrigin: "https://jobs.lever.co", reviewReachedAt: "2026-12-10T14:00:00.000Z", applyClickedAt: null },
  ],
};

const output: ReceiptMatcherOutput = {
  applicationId: "app-target",
  confidence: 0.98,
  evidence: [
    { quote: "Northstar Labs", field: "company" },
    { quote: "Senior Analyst", field: "job_title" },
  ],
};

describe("receipt matcher evidence guard", () => {
  it("accepts a post-Review receipt with company and role evidence bound to the same application", () => {
    expect(guardReceiptMatch(output, receiptInput)).toEqual(output);
  });

  it("rejects an application id that is not in the candidate's open AI Apply list", () => {
    expect(guardReceiptMatch({ ...output, applicationId: "other-candidate-app" }, receiptInput))
      .toEqual({ reject: "unknown_application" });
  });

  it("requires two independent quotes that occur in the subject or redacted body and bind to the app", () => {
    expect(guardReceiptMatch({ ...output, evidence: [{ quote: "Northstar Labs", field: "company" }] }, receiptInput))
      .toEqual({ reject: "insufficient_independent_evidence" });
    expect(guardReceiptMatch({ ...output, applicationId: "app-other", evidence: [
      { quote: "Northstar Labs", field: "company" }, { quote: "Senior Analyst", field: "job_title" },
    ] }, receiptInput)).toEqual({ reject: "evidence_not_bound_to_application" });
  });

  it("rejects a correct company paired with a competing application's portal", () => {
    expect(guardReceiptMatch({ ...output, applicationId: "app-other", evidence: [
      { quote: "Northstar Labs", field: "company" }, { quote: "greenhouse.io", field: "portal" },
    ] }, receiptInput)).toEqual({ reject: "evidence_not_bound_to_application" });
  });

  it("rejects portal evidence from a competing application and requires the message after Review and Apply", () => {
    const wrongPortal = { ...receiptInput, applications: receiptInput.applications.map((application) =>
      application.applicationId === "app-target" ? { ...application, portalOrigin: "https://jobs.lever.co" } : application) };
    expect(guardReceiptMatch({ ...output, evidence: [
      { quote: "Northstar Labs", field: "company" }, { quote: "greenhouse.io", field: "portal" },
    ] }, wrongPortal)).toEqual({ reject: "evidence_not_bound_to_application" });
    expect(guardReceiptMatch(output, { ...receiptInput, receivedAt: "2026-12-10T14:55:00.000Z" }))
      .toEqual({ reject: "receipt_predates_review_or_apply" });
  });

  it("parses strict JSON and rejects malformed confidence, extra keys, and URLs in quotes", () => {
    expect(parseReceiptMatch(JSON.stringify(output))).toEqual(output);
    expect(parseReceiptMatch(JSON.stringify({ ...output, extra: true }))).toEqual({ error: "invalid_shape" });
    expect(parseReceiptMatch(JSON.stringify({ ...output, confidence: 3 }))).toEqual({ error: "invalid_shape" });
    expect(parseReceiptMatch(JSON.stringify({ ...output, evidence: [{ quote: "https://x.invalid/path", field: "portal" }] })))
      .toEqual({ error: "invalid_evidence" });
  });

  it("bounds and redacts the email text sent to the agent", async () => {
    const { buildReceiptMatcherInput } = await import("@/lib/ai/ai-apply-agents/receiptMatcher");
    const safe = buildReceiptMatcherInput({ ...receiptInput, bodyText: `person@example.invalid ${"x".repeat(2000)}` });
    expect(safe.bodyText.length).toBeLessThanOrEqual(1500);
    expect(safe.bodyText).not.toContain("person@example.invalid");
    expect(safe.applications).toHaveLength(2);
  });
});
