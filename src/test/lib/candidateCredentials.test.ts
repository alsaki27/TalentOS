import { describe, expect, it } from "vitest";
import { evaluateCandidateJob, needsClearanceOrCitizenship } from "@/lib/candidateJobMatcher";

const now = new Date("2026-12-27T18:00:00Z");
const gates = (description: string) => evaluateCandidateJob(
  { workAuthorization: "US Citizen", visaStatus: null, preferredLocations: null, resumeText: "Civil engineer" },
  { activeTerms: ["civil engineer"], dismissedTerms: [], additionalRules: "" },
  { title: "Civil Engineer", company: "Acme", location: "TX", description: `${description} ${"Design drainage. ".repeat(20)}`, postedAt: "2026-12-27" },
  { freshnessDays: 3, tierAMin: 0, tierBMin: 0, now },
).hardGates;

describe("required credentials", () => {
  it("does not read 'pe' or 'rn' inside ordinary words as a licence", () => {
    expect(gates("Three years of experience required. Modern tools are a must.")).toEqual([]);
    expect(gates("Willingness to learn is required, and open communication is a must.")).toEqual([]);
  });
  it("does not block on a licence that is only preferred", () => {
    expect(gates("PE license preferred.")).toEqual([]);
  });
  it.each(["PE license required.", "A Professional Engineer license is required.", "Must hold a P.E. license."])("still blocks on: %s", (text) => {
    expect(gates(text)).toContain("Required Professional Engineer (PE) license is not proven by the resume");
  });
  it.each(["Must be a U.S. citizen.", "US citizenship is required.", "An active secret clearance is required."])("skips: %s", (text) => {
    expect(needsClearanceOrCitizenship(text)).toBe(true);
  });
  it.each(["Must be a U.S. citizen or permanent resident.", "US citizenship or green card required.", "No security clearance required."])("keeps: %s", (text) => {
    expect(needsClearanceOrCitizenship(text)).toBe(false);
  });
});
