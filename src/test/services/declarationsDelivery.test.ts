import { expect, it } from "vitest";
import { resolveApplicationFacts, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";

it("delivers an approved declaration to any job of that candidate and to no other candidate", () => {
  const declaration = STANDARD_DECLARATIONS.find(item => item.key === "sponsorship_now_or_future_us")!;
  const fact: CandidateApplicationFact = { id: "f1", candidateId: "c1", revision: 1, jobId: null, section: "Standard declarations",
    question: declaration.question, valueKind: "boolean", disposition: "known", value: false, sourceKind: "candidate_attested",
    sourceRef: "staff-entry:u1", expiresAt: null, reviewState: "approved", reviewedBy: "u1", reviewedAt: new Date().toISOString() };
  for (const job of ["job-1", "job-2"]) expect(resolveApplicationFacts([fact], "c1", job, {}).answers[declaration.question]).toBe("No");
  expect(resolveApplicationFacts([fact], "c2", "job-1", {}).answers[declaration.question]).toBeUndefined();
});
