import { describe, expect, it } from "vitest";
import {
  APPLICATION_PROFILE_NOTES_SECTION,
  applicationQuestionAliases,
  applicationQuestionKey,
  profileMatchesApplicationFact,
  parseApplicationFactDraft,
  resolveApplicationFacts,
  type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";

const candidate = "00000000-0000-0000-0000-000000000001";
const otherCandidate = "00000000-0000-0000-0000-000000000002";
const job = "00000000-0000-0000-0000-000000000003";
const otherJob = "00000000-0000-0000-0000-000000000004";
const now = Date.parse("2026-11-08T00:00:00.000Z");

function fact(overrides: Partial<CandidateApplicationFact> = {}): CandidateApplicationFact {
  return {
    id: "00000000-0000-0000-0000-000000000005",
    candidateId: candidate,
    jobId: null,
    revision: 1,
    section: "Screening",
    question: "Can you commute to this job’s location?",
    disposition: "known",
    valueKind: "boolean",
    value: false,
    sourceKind: "candidate_attested",
    sourceRef: "attestation-1",
    expiresAt: null,
    reviewState: "approved",
    reviewedBy: "00000000-0000-0000-0000-000000000006",
    reviewedAt: "2026-11-07T00:00:00.000Z",
    ...overrides,
  };
}

describe("Candidate application facts", () => {
  it("keeps approved binary travel aliases compatible while preserving quantified and ability distinctions", () => {
    const question = "Are you willing and able to meet the travel requirements for this role?";
    const source = "Are you willing and able to meet the travel requirements of this position";
    const approved = fact({ question: source, value: true });
    expect(applicationQuestionAliases(question)).toContain(source.toLowerCase());
    expect(resolveApplicationFacts([approved], candidate, job, {}, [question], now).answers).toEqual({ [question]: "Yes" });
    const duplicate = fact({ id: "menu", question, valueKind: "option", value: "True" });
    expect(resolveApplicationFacts([approved, duplicate], candidate, job, {}, [question], now).answers).toEqual({ [question]: "Yes" });
    for (const label of ["Are you willing to travel?", "Are you willing and able to travel?",
      "Are you willing to meet the travel requirements for this role?", "Are you willing to travel internationally?",
      "Are you willing and able to meet the 50% travel requirements for this role?"]) {
      expect(resolveApplicationFacts([approved], candidate, job, {}, [label], now).answers).toEqual({});
    }
    for (const changed of [{ value: "No" }, { jobId: otherJob }, { reviewState: "draft" as const },
      { expiresAt: "2001-01-01T00:00:00Z" }]) {
      expect(resolveApplicationFacts([approved, { ...duplicate, ...changed }], candidate, job, {}, [question], now).answers).toEqual({});
    }
  });
  it("accepts only a matching explicit +1 and domestic approval, preserving the approved text and expiry", () => {
    const profile = { phone: "+1 (219) 555-0123" };
    const phone = fact({ id: "a", question: "Phone number", value: "2195550123", valueKind: "text",
      sourceKind: "profile", sourceRef: "phone" });
    const expiresAt = "2026-12-01T00:00:00.000Z";
    const duplicate = fact({ id: "b", question: "Phone", value: "+1.219.555.0123", valueKind: "text", expiresAt });
    expect(applicationQuestionAliases("Phone")).toEqual(["phone number", "mobile phone number", "phone"]);
    expect(profileMatchesApplicationFact(phone, profile)).toBe(true);
    const displayed = resolveApplicationFacts([duplicate, phone], candidate, job, profile, undefined, now);
    expect(displayed.blocked).toEqual([]);
    expect(displayed.answers).toEqual({ "Phone number": "2195550123" });
    expect(displayed.evidence["Phone number"]).toMatchObject({ factId: "a", sourceRef: "profile:phone", expiresAt });
    expect(resolveApplicationFacts([phone], candidate, job, profile, ["Phone"], now).answers).toEqual({ Phone: phone.value });
    expect(resolveApplicationFacts([duplicate], candidate, job, { phone: "2195550123" }, ["Mobile phone number"], now).answers)
      .toEqual({ "Mobile phone number": duplicate.value });
    for (const label of ["Work phone", "Phone extension", "Phone country code", "Reference phone", "Country"]) {
      expect(resolveApplicationFacts([phone], candidate, job, profile, [label], now).answers).toEqual({});
    }
    for (const other of ["+1 (219) 555-0124", "+44 2195550123", "12195550123", "+1 219 555 0123 ext. 99",
      "+1 (219) 555-012", "00 1 2195550123", "+1 (219 555-0123", "+1 219 555 0123\n", "+1 219 555 0123 x"]) {
      expect(resolveApplicationFacts([phone], candidate, job, { phone: other }, ["Phone"], now).answers).toEqual({});
      expect(resolveApplicationFacts([phone, { ...duplicate, value: other }], candidate, job, profile, undefined, now).blocked)
        .toEqual([{ question: "Phone number", reason: "conflict" }]);
    }
    for (const value of ["1195550123", "2190550123"]) {
      expect(profileMatchesApplicationFact({ ...phone, value }, { phone: "+1 " + value })).toBe(false);
    }
    expect(resolveApplicationFacts([phone, duplicate], candidate, job, profile, undefined, Date.parse(expiresAt)).answers).toEqual({});
  });

  it("does not let Phone aliases supply invalid numbers, infer a country, or override a missing or stale approval", () => {
    const profile = { phone: "+1 (219) 555-0123" };
    const phone = fact({ question: "Phone", value: "2195550123", valueKind: "text" });
    expect(resolveApplicationFacts([], candidate, job, profile, ["Phone"], now).answers).toEqual({});
    for (const override of [{ value: "2195550124" }, { reviewState: "draft" as const }, { reviewedAt: null },
      { reviewState: "revoked" as const }, { expiresAt: "2025-12-01T00:00:00.000Z" },
      { disposition: "declined" as const, value: null }, { candidateId: otherCandidate }]) {
      expect(resolveApplicationFacts([{ ...phone, ...override }], candidate, job, profile, ["Phone number"], now).answers).toEqual({});
    }
    for (const value of ["N/A", "unknown", "123", "0000000000", "+1 219 555", "+1 219 555 0123 ext. 9", "+1 219 555 0123 / 11"]) {
      expect(resolveApplicationFacts([{ ...phone, value }], candidate, job, {}, undefined, now).answers).toEqual({});
    }
    expect(resolveApplicationFacts([{ ...phone, value: "+442079460123" }], candidate, job,
      { phone: "+44 20 7946 0123" }, undefined, now).answers).toEqual({ "Phone number": "+442079460123" });
  });

  it("matches only the spacing variant of the exact sponsorship question and blocks opposing answers", () => {
    const question = "Will you now or in the future require sponsorship?";
    const variant = "Will you now or in the future require sponsorship ?";
    const approved = fact({ question: variant });
    expect(applicationQuestionAliases(question)).toEqual([question.toLowerCase(), variant.toLowerCase()]);
    expect(resolveApplicationFacts([approved], candidate, job, {}, [question], now).answers).toEqual({ [question]: "No" });
    expect(resolveApplicationFacts([approved], candidate, job, {}, ["Will you now or in the future require sponsorship from us?"], now).answers).toEqual({});
    expect(resolveApplicationFacts([approved, fact({ id: "duplicate", question, value: true })], candidate, job, {}, undefined, now).blocked)
      .toEqual([{ question, reason: "conflict" }]);
  });

  it("accepts identical approved skills Yes/No responses across controls, keeping the earliest expiry", () => {
    const question = "Do you have experience with React?";
    const expiresAt = "2026-12-01T00:00:00.000Z";
    const approvals = [fact({ question }), fact({ id: "menu", question, valueKind: "option", value: "No", expiresAt }),
      fact({ id: "text", question, valueKind: "text", value: "No" })];
    const result = resolveApplicationFacts(approvals, candidate, job, {}, undefined, now);
    expect(result.answers).toEqual({ [question]: "No" });
    expect(result.evidence[question]).toMatchObject({ factId: approvals[0].id, expiresAt });
    expect(resolveApplicationFacts(approvals, candidate, job, {}, undefined, Date.parse(expiresAt)).answers).toEqual({});
    for (const override of [{ value: "Yes" }, { value: "N/A" }, { jobId: otherJob },
      { reviewState: "draft" as const }, { sourceKind: "document" as const, sourceRef: "other" }]) {
      expect(resolveApplicationFacts([approvals[0], { ...approvals[1], ...override }], candidate, job, {}, undefined, now).answers).toEqual({});
    }
    for (const restricted of ["Will you now or in the future require sponsorship?", "Do you have experience with this employer?",
      "Do you have experience with disabilities?", "Are you 18?", "Do you accept the privacy policy?"]) {
      expect(resolveApplicationFacts(approvals.map(row => ({ ...row, question: restricted })), candidate, job, {}, undefined, now).answers)
        .toEqual({});
    }
  });

  it("keeps staff notes out of the worker even when a legacy client approved a note", () => {
    const note = fact({ section: APPLICATION_PROFILE_NOTES_SECTION, valueKind: "text", value: "Private staff context" });
    expect(parseApplicationFactDraft(note)).not.toBeNull();
    expect(parseApplicationFactDraft({ ...note, jobId: job })?.jobId).toBeNull();
    expect(resolveApplicationFacts([note], candidate, job, {}, undefined, now))
      .toEqual({ answers: {}, evidence: {}, blocked: [] });
    expect(resolveApplicationFacts([note], candidate, job, {}, [note.question], now).answers).toEqual({});
  });

  it("validates typed values and keeps false and zero distinct from unknown", () => {
    const draft = fact();
    expect(parseApplicationFactDraft(draft)?.value).toBe(false);
    expect(parseApplicationFactDraft({ ...draft, valueKind: "integer", value: 0 })?.value).toBe(0);
    expect(parseApplicationFactDraft({ ...draft, value: "false" })).toBeNull();
    expect(parseApplicationFactDraft({ ...draft, disposition: "unknown", value: false })).toBeNull();
    expect(parseApplicationFactDraft({ ...draft, disposition: "declined", value: null })?.value).toBeNull();
    expect(parseApplicationFactDraft({ ...draft, valueKind: "date", value: "2026-02-30" })).toBeNull();
  });

  it("reads two spellings of the United States as one country and keeps every other difference", () => {
    const first = fact({ question: "Country", valueKind: "text", value: "United States" });
    const second = fact({ id: "second", question: "Country", valueKind: "option", value: "United States of America" });
    const read = (...rows: CandidateApplicationFact[]) => resolveApplicationFacts(rows, candidate, job, {}, [rows[0].question], now);
    expect(read(first, second)).toMatchObject({ answers: { Country: "United States" }, blocked: [] });
    expect(read(first, { ...second, value: "Canada" }).blocked).toEqual([{ question: "Country", reason: "conflict" }]);
    // One record that still waits for review keeps the answer back.
    expect(read(first, { ...second, reviewState: "draft", reviewedBy: null, reviewedAt: null }).answers).toEqual({});
    const other = "Country of citizenship";
    expect(read({ ...first, question: other }, { ...second, question: other }).blocked).toEqual([{ question: other, reason: "conflict" }]);
  });

  it("reuses identical approved answers from legacy jobs while isolating the candidate", () => {
    const row = fact({ jobId: job });
    const question = "CAN YOU COMMUTE TO THIS JOB'S LOCATION?";
    const result = resolveApplicationFacts([
      row,
      fact({ id: "cross-candidate", candidateId: otherCandidate, jobId: job, value: true }),
      fact({ id: "cross-job", jobId: otherJob, value: false }),
    ], candidate, job, {}, [question], now);
    expect(result.answers).toEqual({ [question]: "No" });
    expect(result.evidence).toEqual({
      [question]: { factId: row.id, revision: 1, sourceRef: "candidate_attested:attestation-1" },
    });
    expect(result.blocked).toEqual([]);
  });

  it("keeps a newer draft from leaking the previous approval across applications", () => {
    const previous = fact({ jobId: job });
    const result = resolveApplicationFacts([
      previous,
      fact({ id: "generic", value: true }),
      { ...previous, revision: 2, reviewState: "draft", reviewedBy: null, reviewedAt: null },
    ], candidate, job, {}, undefined, now);
    expect(result.answers).toEqual({});
    expect(result.blocked).toEqual([{ question: previous.question, reason: "conflict" }]);
  });

  it("saves all answers at candidate scope while validating legacy job IDs", () => {
    expect(parseApplicationFactDraft(fact({ jobId: job }))?.jobId).toBeNull();
    expect(parseApplicationFactDraft({ ...fact(), jobId: "invalid" })).toBeNull();
  });

  it("reuses approved contact aliases from a different application with their original evidence", () => {
    const name = fact({ id: "name", jobId: otherJob, question: "Name", valueKind: "text", value: "Sample Applicant" });
    const email = fact({ id: "email", jobId: otherJob, question: "E-mail", valueKind: "text", value: "sample@example.test" });
    const result = resolveApplicationFacts([name, email], candidate, job, {}, undefined, now);
    expect(result.answers).toEqual({ "Full name": "Sample Applicant", "Email address": "sample@example.test" });
    expect(result.evidence["Full name"]).toMatchObject({ factId: name.id, revision: 1 });
    expect(result.evidence["Email address"]).toMatchObject({ factId: email.id, revision: 1 });
    expect(resolveApplicationFacts([name, email], candidate, job, {}, ["Full name", "Email address"], now).blocked).toEqual([]);
    expect(applicationQuestionKey("  EMAIL address ")).toBe(applicationQuestionKey("E-mail"));
    expect(applicationQuestionKey("LinkedIn profile name")).not.toBe(applicationQuestionKey("Full name"));
    expect(applicationQuestionKey("Mobile phone number")).toBe(applicationQuestionKey("Phone number"));
    expect(applicationQuestionKey("Work phone number")).not.toBe(applicationQuestionKey("Phone number"));
  });

  it("does not silently choose between different candidate answers from legacy jobs", () => {
    const result = resolveApplicationFacts([
      fact({ id: "first", jobId: job }),
      fact({ id: "second", jobId: otherJob, value: true }),
    ], candidate, otherJob, {}, undefined, now);
    expect(result.answers).toEqual({});
    expect(result.blocked).toEqual([{ question: fact().question, reason: "conflict" }]);
  });

  it("requires every duplicate approval to remain usable before collapsing it", () => {
    const approved = fact({ id: "approved", jobId: job });
    const duplicate = fact({ id: "duplicate", jobId: otherJob, reviewState: "draft", reviewedBy: null, reviewedAt: null });
    expect(resolveApplicationFacts([approved, duplicate], candidate, job, {}, undefined, now).blocked)
      .toEqual([{ question: approved.question, reason: "unreviewed" }]);
    expect(resolveApplicationFacts([approved, { ...duplicate, reviewState: "approved", reviewedBy: "reviewer", reviewedAt: "2026-11-07T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }], candidate, job, {}, undefined, now).blocked)
      .toEqual([{ question: approved.question, reason: "expired" }]);
  });

  it("includes an approved answer expiry in its evidence and omits it for nonexpiring facts", () => {
    const expiresAt = "2026-11-09T00:00:00.000Z";
    const row = fact({ expiresAt });
    const result = resolveApplicationFacts([row], candidate, job, {}, undefined, now);
    expect(result.answers).toEqual({ [row.question]: "No" });
    expect(result.evidence[row.question]).toEqual({
      factId: row.id, revision: row.revision, sourceRef: "candidate_attested:attestation-1", expiresAt,
    });
    const nonexpiring = resolveApplicationFacts([fact()], candidate, job, {}, undefined, now);
    expect(Object.hasOwn(nonexpiring.evidence[row.question], "expiresAt")).toBe(false);
  });

  it("bounds collapsed duplicate approvals by their earliest expiry without replacing selected provenance", () => {
    const selected = fact({ id: "first", expiresAt: null });
    const soon = fact({ id: "second", expiresAt: "2026-11-09T00:00:00.000Z" });
    const later = fact({ id: "third", expiresAt: "2026-11-10T00:00:00.000Z" });
    for (const rows of [[selected, soon, later], [later, soon, selected]]) {
      expect(resolveApplicationFacts(rows, candidate, job, {}, undefined, now).evidence[selected.question]).toEqual({
        factId: selected.id, revision: selected.revision, sourceRef: "candidate_attested:attestation-1",
        expiresAt: soon.expiresAt,
      });
      expect(resolveApplicationFacts(rows, candidate, job, {}, undefined, Date.parse(soon.expiresAt!)))
        .toEqual({ answers: {}, evidence: {}, blocked: [{ question: selected.question, reason: "expired" }] });
    }
  });

  it.each([
    { reviewState: "draft", reviewedBy: null, reviewedAt: null },
    { expiresAt: "2026-11-07T00:00:00Z" },
  ] satisfies Partial<CandidateApplicationFact>[])("surfaces contradictory known values before individual usability blockers", (overrides) => {
    const approved = fact({ id: "approved", question: "Email address", valueKind: "text", value: "first@example.test" });
    const duplicate = fact({ id: "duplicate", question: "E-mail", valueKind: "text", value: "second@example.test", ...overrides });
    for (const rows of [[approved, duplicate], [duplicate, approved]]) {
      expect(resolveApplicationFacts(rows, candidate, job, {}, undefined, now))
        .toEqual({ answers: {}, evidence: {}, blocked: [{ question: "Email address", reason: "conflict" }] });
    }
  });

  it("compares typed values and never revives an expired latest revision", () => {
    const approved = fact({ id: "approved", valueKind: "integer", value: 3 });
    const differentlyTyped = fact({ id: "duplicate", valueKind: "text", value: "3", reviewState: "draft", reviewedBy: null, reviewedAt: null });
    expect(resolveApplicationFacts([approved, differentlyTyped], candidate, job, {}, undefined, now).blocked)
      .toEqual([{ question: approved.question, reason: "conflict" }]);
    expect(resolveApplicationFacts([approved, { ...approved, revision: 2, expiresAt: "2026-11-07T00:00:00Z" }], candidate, job, {}, undefined, now))
      .toEqual({ answers: {}, evidence: {}, blocked: [{ question: approved.question, reason: "expired" }] });
  });

  it.each([
    [fact({ expiresAt: "2026-11-08T00:00:00.000Z" }), "expired"],
    [fact({ disposition: "declined", value: null }), "declined"],
    [fact({ disposition: "unknown", value: null }), "unknown"],
    [fact({ reviewState: "revoked" }), "unreviewed"],
    [fact({ sourceKind: "profile", sourceRef: "email", valueKind: "text", value: "old@example.test" }), "unreviewed"],
  ] as const)("blocks expired, declined, unknown, revoked, or stale source data", (row, reason) => {
    expect(resolveApplicationFacts([row], candidate, job, { email: "new@example.test" }, undefined, now))
      .toEqual({ answers: {}, evidence: {}, blocked: [{ question: row.question, reason }] });
  });

  it("blocks duplicate active facts and allows a reviewed answer after its duplicate is revoked", () => {
    const row = fact();
    const duplicate = fact({ id: "duplicate", value: true });
    expect(resolveApplicationFacts([row, duplicate], candidate, job, {}, undefined, now).blocked)
      .toEqual([{ question: row.question, reason: "conflict" }]);
    expect(resolveApplicationFacts([row, { ...duplicate, reviewState: "revoked" }], candidate, job, {}, undefined, now).answers)
      .toEqual({ [row.question]: "No" });
    expect(resolveApplicationFacts([row], candidate, job, {}, ["A different question"], now).blocked)
      .toEqual([{ question: "A different question", reason: "unknown" }]);
  });
});
