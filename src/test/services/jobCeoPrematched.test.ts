import { describe, expect, it } from "vitest";
import { prematchedReason } from "@/server/services/jobCeoService";

describe("prematchedReason", () => {
  it("keeps job_pool postings that carry a field match", () => {
    expect(prematchedReason({ raw: { source: "job_pool", prematched: true, match_reason: "title 'Accountant'" } }))
      .toBe("Pre-matched: title 'Accountant'");
    expect(prematchedReason({ raw: JSON.stringify({ source: "job_pool", prematched: true }) }))
      .toBe("Pre-matched: field match");
  });

  it("keeps public-sector postings that carry a field match, but not title-filtered ones", () => {
    expect(prematchedReason({ raw: { source: "publicsector-va", prematched: true, match_reason: "title 'Civil Engineer'" } }))
      .toBe("Pre-matched: title 'Civil Engineer'");
    expect(prematchedReason({ raw: { source: "publicsector-va" } })).toBeNull();
  });

  it("leaves every other source to the QA Bouncer", () => {
    expect(prematchedReason({ raw: { source: "openjobdata", prematched: true } })).toBeNull();
    expect(prematchedReason({ raw: { source: "job_pool" } })).toBeNull();
    expect(prematchedReason({ raw: "not json" })).toBeNull();
    expect(prematchedReason({})).toBeNull();
  });
});
