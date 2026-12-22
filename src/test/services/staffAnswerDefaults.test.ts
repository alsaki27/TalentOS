import { expect, it } from "vitest";
import { applicationQuestionKey, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { staffAnswerDefaults } from "@/server/services/staffAnswerDefaults";

const saved: CandidateApplicationFact = {
  id: "id", candidateId: "candidate", jobId: null, revision: 2, question: "Which software have you used?",
  valueKind: "text", value: "CAD", disposition: "known", sourceKind: "candidate_attested", sourceRef: "verified",
  reviewState: "approved", reviewedBy: "staff", reviewedAt: "2026-01-01T00:00:00Z", expiresAt: null, section: "Screening",
};
function defaults(changes: Partial<CandidateApplicationFact> = {}, other: CandidateApplicationFact[] = [], live = true) {
  const fact = { ...saved, ...changes };
  const observed = new Map([[applicationQuestionKey(fact.question), Date.parse("2026-02-01T00:00:00Z")]]);
  return staffAnswerDefaults("candidate", {}, [fact, ...other], [{ question: fact.question }], new Map(), [],
    live ? observed : undefined);
}

it("offers one exact professional approval only on a live ticket and preserves its literal value", () => {
  expect(defaults()).toEqual([{ question: saved.question, source: "candidate", answer: "CAD", valueType: "text" }]);
  expect(defaults({ valueKind: "boolean", value: false })[0]?.answer).toBe(false);
  expect(defaults({}, [], false)).toEqual([]);
  expect(defaults({}, [{ ...saved, id: "other", value: "conflict" }])).toEqual([]);
});

it("prefills a previously approved equivalent travel response if a repeat still requires explicit staff review", () => {
  const question = "Are you willing and able to meet the travel requirements for this role?";
  const source = "Are you willing and able to meet the travel requirements of this position?";
  const fact: CandidateApplicationFact = { ...saved, question: source, valueKind: "option", value: "Yes" };
  const key = applicationQuestionKey(question);
  const seen = new Map([[key, Date.parse("2026-02-01T00:00:00Z")]]);
  const read = (rows: CandidateApplicationFact[], choices: string[]) => staffAnswerDefaults("candidate", {}, rows,
    [{ question }], new Map([[key, { question, choices }]]), [], seen);
  expect(read([fact], ["True","False"])).toEqual([{ question, source: "candidate", answer: "True", valueType: "option" }]);
  expect(read([fact], ["Yes, 50%","No"])).toEqual([]);
  expect(read([fact, { ...fact, id: "other", value: "No" }], ["Yes","No"])).toEqual([]);
  expect(read([{ ...fact, jobId: "legacy" }], ["Yes","No"])).toEqual([]);
});

it("keeps sensitive statements, other candidates and untrusted or application-specific approvals out of prior answers", () => {
  for (const changes of [
    { candidateId: "other" }, { jobId: "other" }, { sourceRef: "uploaded", sourceKind: "document" },
    { expiresAt: "2001-01-01T00:00:00Z" }, { reviewState: "revoked" }, { reviewState: "draft" },
    { disposition: "declined", value: null }, { disposition: "unknown", value: null },
    { question: "Which software did you use at this company?" },
    { question: "How many years of experience do you have?" },
    { question: "Do you need sponsorship for software development?" },
    { question: "Are you authorized to work?" }, { question: "Do you have a security clearance?" },
    { question: "Are you 18 years of age or older?" }, { value: "private@example.test" },
  ] as const) {
    expect(defaults(changes)).toEqual([]);
  }
});
