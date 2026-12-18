import { describe, expect, it } from "vitest";
import {
  buildPostingScreenerUserText,
  guardPostingScreen,
  parsePostingScreen,
  type PostingScreenerInput,
  type PostingScreenerOutput,
} from "@/lib/ai/ai-apply-agents/postingScreener";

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

  it("only sends the stored posting and capped permitted facts to the model", () => {
    const request = JSON.parse(buildPostingScreenerUserText(input));
    expect(request.postingText).toBe(input.postingText);
    expect(request.approvedFacts).toHaveLength(1);
    expect(request.recentSameCompanyApplications).toEqual([]);
    expect(JSON.stringify(request)).not.toContain("http");
  });
});
