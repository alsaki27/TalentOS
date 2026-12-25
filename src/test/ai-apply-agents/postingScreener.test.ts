import { describe, expect, it } from "vitest";
import {
  buildPostingScreenerUserText,
  guardPostingScreen,
  parsePostingScreen,
  type PostingScreenerInput,
  type PostingScreenerOutput,
} from "@/lib/ai/ai-apply-agents/postingScreener";
import { reconcileOpinions, verificationTrigger } from "@/lib/ai/ai-apply-agents/secondOpinion";

const input: PostingScreenerInput = {
  postingText: "This role is based in Houston. Applicants must be authorized to work in the United States.",
  job: { title: "Software Engineer", company: "Example Company", location: "Houston, TX" },
  approvedFacts: [{ id: "fact-location-1", kind: "location", question: "Preferred locations", value: "Houston or remote" }],
  referencesRequired: false,
  recentSameCompanyApplications: [],
};

const output = (values: Partial<PostingScreenerOutput> = {}): PostingScreenerOutput => ({
  verdict: "hold",
  reasons: [{ code: "location_conflict", quote: "This role is based in Houston.", factId: "fact-location-1" }],
  confidence: 0.94,
  ...values,
});

describe("posting screener guards", () => {
  it("accepts quotes after whitespace normalization and supplied fact ids", () => {
    const result = guardPostingScreen(output({ reasons: [{ code: "location_conflict", quote: "This role is based in   Houston.", factId: "fact-location-1" }] }), input);
    expect(result).toMatchObject({ verdict: "hold", reasons: [{ code: "location_conflict", factId: "fact-location-1" }] });
  });

  it("rejects a pass verdict that still carries a hold reason and evidence", () => {
    expect(guardPostingScreen(output({ verdict: "pass" }), input))
      .toEqual({ reject: "pass_contains_hold_reasons" });
  });

  it("converts an unsupported hold to pass with an unverified-hold marker", () => {
    const result = guardPostingScreen(output({ reasons: [{ code: "location_conflict", quote: "Remote work is not allowed.", factId: "fact-location-1" }] }), input);
    expect(result).toMatchObject({ verdict: "pass", reasons: [], unverifiedHold: true });
  });

  it("rejects fact ids that were not in the approved input", () => {
    expect(guardPostingScreen(output({ reasons: [{ code: "location_conflict", quote: "This role is based in Houston.", factId: "other-id" }] }), input))
      .toEqual({ reject: "unknown_fact_id" });
  });

  it("rejects unknown reason codes", () => {
    expect(guardPostingScreen(output({ reasons: [{ code: "visa_sponsorship" as any, quote: "This role is based in Houston." }] }), input))
      .toEqual({ reject: "unknown_reason_code" });
  });

  it("rejects malformed JSON, invalid verdicts, and overlong quotes", () => {
    expect(parsePostingScreen("not json")).toEqual({ error: "invalid_json" });
    expect(parsePostingScreen(JSON.stringify({ ...output(), verdict: "reject" }))).toEqual({ error: "invalid_output" });
    expect(parsePostingScreen(JSON.stringify(output({ reasons: [{ code: "other", quote: "q".repeat(1001) }] })))).toEqual({ error: "invalid_reason" });
  });

  it("holds only when the quote and an approved answer really conflict", () => {
    const facts = [["sponsor-yes", "sponsorship", "Yes"], ["sponsor-no", "sponsorship", "No"], ["cleared", "clearance", "Yes"],
      ["uncleared", "clearance", "None"], ["unlicensed", "license", "No"], ["graduated", "education", "May 2024"]] as const;
    const verdict = (code: string, quote: string, factId?: string) => (guardPostingScreen(
      output({ reasons: [{ code: code as any, quote, ...(factId && { factId }) }] }),
      { ...input, postingText: quote, approvedFacts: facts.map(([id, kind, value]) => ({ id, kind, question: kind, value })) }) as PostingScreenerOutput).verdict;
    const refuses = "We are unable to sponsor visas for this role.";
    expect(verdict("sponsorship_conflict", refuses, "sponsor-yes")).toBe("hold");
    expect(verdict("sponsorship_conflict", refuses, "sponsor-no")).toBe("pass");
    expect(verdict("sponsorship_conflict", refuses)).toBe("pass");
    expect(verdict("sponsorship_conflict", refuses, "uncleared")).toBe("pass");
    expect(verdict("sponsorship_conflict", "We value teamwork.", "sponsor-yes")).toBe("pass");
    expect(verdict("clearance_required", "An active Secret clearance is required.", "uncleared")).toBe("hold");
    expect(verdict("clearance_required", "An active Secret clearance is required.", "cleared")).toBe("pass");
    expect(verdict("clearance_required", "A Secret clearance is a plus.", "uncleared")).toBe("pass");
    expect(verdict("license_required", "A PE license is required.", "unlicensed")).toBe("hold");
    expect(verdict("student_only", "Applicants must be currently enrolled in a degree program.", "graduated")).toBe("hold");
    expect(verdict("posting_closed", "This position has been filled.")).toBe("hold");
    expect(verdict("other", "This position has been filled.")).toBe("pass");
  });

  it("reads real closed wording and leaves open postings alone", () => {
    const verdict = (quote: string) => (guardPostingScreen(output({ reasons: [{ code: "posting_closed", quote }] }),
      { ...input, postingText: quote }) as PostingScreenerOutput).verdict;
    for (const closed of ["This requisition closed on November 3.", "The posting is closed.", "We have stopped accepting applications.",
      "This vacancy has been withdrawn.", "This listing expired on December 1.", "Applications for the fall cohort ended October 21."])
      expect(verdict(closed), closed).toBe("hold");
    for (const open of ["This role accepts applications through November 30.", "Applications are reviewed until the position is filled.",
      "Apply before the posting is closed.", "The posting closes on December 30.", "We closed our funding round.",
      "Applications for this role will be closed on March 3.", "The previous opening was filled; this one is open.",
      "Applications for the 2025 cohort have closed, but 2026 applications are now open.", "Track every job closed in the CRM."])
      expect(verdict(open), open).toBe("pass");
  });

  it("keeps a hold only for reasons both models found", () => {
    const hold = output({ reasons: [{ code: "location_conflict", quote: "a" }, { code: "posting_closed", quote: "b" }] });
    expect(verificationTrigger("ai_apply_posting_screener", input, hold, hold)).toBe("conflict");
    expect(verificationTrigger("ai_apply_posting_screener", input, hold, { ...hold, verdict: "pass", reasons: [] })).toBeNull();
    expect(reconcileOpinions("ai_apply_posting_screener", hold, output({ reasons: [{ code: "posting_closed", quote: "b" }] })).output)
      .toMatchObject({ reasons: [{ code: "posting_closed" }] });
    expect(reconcileOpinions("ai_apply_posting_screener", hold, null).output).toBeNull();
  });

  it("only sends the stored posting and capped permitted facts to the model", () => {
    const request = JSON.parse(buildPostingScreenerUserText(input));
    expect(request.postingText).toBe(input.postingText);
    expect(request.approvedFacts).toHaveLength(1);
    expect(request.recentSameCompanyApplications).toEqual([]);
    expect(JSON.stringify(request)).not.toContain("http");
  });
});
