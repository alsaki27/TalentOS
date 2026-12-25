import { beforeEach, describe, expect, it, vi } from "vitest";
import { getApprovedApplicationAnswers, getCurrentApprovedAnswerMatcherSource, listCandidateApplicationFacts } from "@/server/services/candidateApplicationFactsService";
import { pendingReportedQuestions } from "@/server/services/candidateApplicationFactsService";
import { applicationQuestionKey, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne, sql: vi.fn() }));

const candidateId = "00000000-0000-0000-0000-000000000001";
const requestedJob = "00000000-0000-0000-0000-000000000002";
const legacyJob = "00000000-0000-0000-0000-000000000003";
const approvedName = {
  id: "00000000-0000-0000-0000-000000000004", candidateId, jobId: legacyJob, revision: 1,
  section: "Contact", question: "Name", disposition: "known", valueKind: "text", value: "Sample Applicant",
  sourceKind: "profile", sourceRef: "name", expiresAt: null, reviewState: "approved",
  reviewedBy: "reviewer", reviewedAt: "2026-11-18T00:00:00.000Z",
} as const;

describe("candidate-wide application facts retrieval", () => {
  it("delivers the matching approved compensation period and reuses its source in the pending-answer check", async () => {
    const question = "What is your ideal compensation? Please state whether the figure is hourly or annual.";
    const exact: CandidateApplicationFact = { ...approvedName, jobId: null, question, section: "Screening", valueKind: "text",
      value: "$70000 - $100000", sourceKind: "document", sourceRef: "staff-entry:reviewer:worker-request:current" };
    const source: CandidateApplicationFact = { ...exact, id: legacyJob,
      question: "After reading the job description for this role, what are your salary expectations?",
      value: "$70,000 to $100,000 per year", sourceRef: "staff-entry:reviewer:worker-request:earlier" };
    const rows = [exact, source];
    mocks.query.mockImplementation((sql: string) => sql.includes("global_application_answers") ? [] : rows);
    mocks.queryOne.mockResolvedValue({});
    const answers = await getApprovedApplicationAnswers(candidateId, requestedJob, [question], "leased_ats_preparation");
    expect(answers.answers[question]).toBe(source.value);
    expect(answers.evidence[question]).toMatchObject({ factId: source.id, revision: source.revision,
      sourceRef: "document:" + source.sourceRef, candidateWide: true });
    const seen = new Map([[applicationQuestionKey(question), Date.parse("2026-12-02T10:00:00Z")]]);
    const pending = (facts: CandidateApplicationFact[], ids = new Set(["current"])) =>
      pendingReportedQuestions(candidateId, {}, facts, [question], seen, new Map(), [], ids);
    expect(await pending(rows)).toEqual(new Set());
    expect(await pending(rows, new Set(["earlier"]))).toEqual(new Set([question]));
    for (const change of [{ value: "$70000-$110000 per year" }, { jobId: legacyJob }, { reviewState: "draft" as const },
      { disposition: "declined" as const, value: null }, { expiresAt: "2001-01-01T00:00:00Z" },
      { candidateId: legacyJob }]) {
      expect(await pending([exact, { ...source, ...change }])).toEqual(new Set([question]));
    }
  });
  it("retains a compensation question when an older approved range lacks the period required by the employer", async () => {
    const question="What is your ideal compensation? Please state whether the figure is hourly or annual.";
    const fact: CandidateApplicationFact={...approvedName, question, jobId:null, section:"Screening", valueKind:"text",
      value:"$70000 - $100000", sourceKind:"document",sourceRef:"staff-entry:reviewer:worker-request:current",
      reviewedAt:"2026-11-19T00:00:00.000Z"};
    const reported=new Map([[applicationQuestionKey(question),Date.parse("2026-11-18T00:00:00.000Z")]]);
    const pending=(value:string)=>pendingReportedQuestions(candidateId,{},[{...fact,value}],[question],reported,new Map(),[],new Set(["current"]));
    expect(await pending(fact.value as string)).toEqual(new Set([question]));
    expect(await pending("$70000 - $100000 annual")).toEqual(new Set());
  });
  it("reuses an approved compatible travel response across tickets and preserves failed, conflicting or qualified questions", async () => {
    const question = "Are you willing and able to meet the travel requirements for this role?";
    const source = "Are you willing and able to meet the travel requirements of this position?";
    const fact: CandidateApplicationFact = { ...approvedName, question: source, jobId: null, section: "Screening",
      valueKind: "boolean", value: true, sourceKind: "document", sourceRef: "staff-entry:reviewer:worker-request:prior" };
    const seen = new Map([[applicationQuestionKey(question), Date.parse("2026-12-02T10:00:00Z")]]);
    const pending = (rows: CandidateApplicationFact[], choices = ["True","False"], requestIds = new Set<string>()) =>
      pendingReportedQuestions(candidateId, {}, rows, [question], seen,
        new Map([[applicationQuestionKey(question), { question, choices }]]), [], requestIds);
    expect(await pending([fact])).toEqual(new Set());
    expect(await pending([fact], ["Yes","No"])).toEqual(new Set());
    expect(await pending([fact], ["Yes, 75%","No"])).toEqual(new Set([question]));
    expect(await pending([fact], ["Yes","True","No"])).toEqual(new Set([question]));
    expect(await pending([fact], ["Yes","No"], new Set(["prior"]))).toEqual(new Set([question]));
    for (const changes of [{ jobId: legacyJob }, { reviewState: "draft" as const }, { value: null, disposition: "declined" as const },
      { expiresAt: "2001-01-01T00:00:00Z" }, { question: "Are you willing to travel?" },
      { question: "Are you willing and able to travel 50%?" }, { sourceKind: "profile" as const, sourceRef: "name" }]) {
      expect(await pending([{ ...fact, ...changes }])).toEqual(new Set([question]));
    }
    expect(await pending([fact, { ...fact, id: "other", value: false }])).toEqual(new Set([question]));
    mocks.query.mockImplementation((sql: string) => sql.includes("global_application_answers") ? [] : [fact]);
    mocks.queryOne.mockResolvedValue({});
    const result = await getApprovedApplicationAnswers(candidateId, requestedJob, undefined, "leased_ats_preparation");
    expect(result.answers[question]).toBe("Yes");
    expect(result.evidence[question]?.candidateWide).toBe(true);
    expect((await getApprovedApplicationAnswers(candidateId, requestedJob)).evidence[question]?.candidateWide).toBeUndefined();
    mocks.query.mockImplementation((sql: string) => sql.includes("global_application_answers") ? [] : [{ ...fact, jobId: legacyJob }]);
    expect((await getApprovedApplicationAnswers(candidateId, requestedJob, undefined, "leased_ats_preparation")).evidence[question]?.candidateWide).toBeUndefined();
  });
  it("reuses an approved Word-imported phone only with independent current profile agreement", async () => {
    const phone: CandidateApplicationFact = {
      ...approvedName, question: "Phone number", jobId: null, revision: 7,
      value: "2195550123", valueKind: "text", disposition: "known", reviewState: "approved",
      sourceKind: "document", sourceRef: "Candidates Details (1).docx, Word paragraph 340",
    };
    const profile = { phone: "+1 (219) 555-0123" };
    const seen = new Map([[applicationQuestionKey("Phone"), Date.parse("2026-12-02T10:00:00Z")]]);
    async function check(rows: CandidateApplicationFact[], current: { phone?: string } = profile) {
      mocks.queryOne.mockResolvedValue(current);
      mocks.query.mockImplementation((sql: string) => sql.includes("global_application_answers") ? [] : rows);
      const leased = await getApprovedApplicationAnswers(candidateId, requestedJob, undefined, "leased_ats_preparation");
      const pending = await pendingReportedQuestions(candidateId, current, rows, ["Phone"], seen, new Map(), [], new Set(["prior"]));
      return { leased, pending };
    }
    const { leased, pending } = await check([phone]);
    expect(leased.answers).toEqual({ "Phone number": phone.value });
    expect(leased.evidence["Phone number"]).toEqual({ factId: phone.id, revision: 7,
      sourceRef: "document:" + phone.sourceRef, profilePhoneVerified: true });
    expect(pending.size).toBe(0);
    expect((await getApprovedApplicationAnswers(candidateId, requestedJob)).evidence["Phone number"])
      .not.toHaveProperty("profilePhoneVerified");
    expect(await pendingReportedQuestions(candidateId, profile, [phone], ["Phone"], seen, new Map([
      [applicationQuestionKey("Phone"), { question: "Phone", choices: ["2195550123", "2195550124"] }],
    ]), [])).toEqual(new Set(["Phone"]));
    for (const change of [
      { jobId: legacyJob }, { candidateId: legacyJob }, { reviewedAt: null }, { reviewedBy: null },
      { reviewState: "revoked" }, { reviewState: "draft" }, { expiresAt: "2001-01-01T00:00:00Z" },
      { disposition: "declined", value: null }, { value: "2195550124" }, { value: "2195550123 x123" },
      { question: "Work phone" }, { question: "Reference phone" }, { sourceRef: "unverified" },
      { sourceRef: "Other.docx, Word paragraph 340" }, { sourceRef: "Candidates Details.docx, Word paragraph 0" },
      { sourceRef: "folder/" + phone.sourceRef }, { sourceRef: phone.sourceRef + " extra" },
    ] as const) {
      const blocked = await check([{ ...phone, ...change }]);
      expect(blocked.pending).toEqual(new Set(["Phone"]));
      expect(Object.values(blocked.leased.evidence).some(proof => proof.profilePhoneVerified)).toBe(false);
    }
    for (const current of [{}, { phone: "+44 2195550123" }, { phone: "2195550124" }]) {
      const blocked = await check([phone], current);
      expect(blocked.pending).toEqual(new Set(["Phone"]));
      expect(blocked.leased.evidence["Phone number"]?.profilePhoneVerified).toBeUndefined();
    }
    for (const other of [{ value: "2195550124" }, { sourceRef: "staff-entry:reviewer:worker-request:prior" }]) {
      const blocked = await check([phone, { ...phone, id: "z", ...other }]);
      expect(blocked.pending).toEqual(new Set(["Phone"]));
      expect(blocked.leased.evidence["Phone number"]?.profilePhoneVerified).toBeUndefined();
    }
  });

  it("does not re-ask Greenhouse Phone for an existing domestic approval with the same explicit +1 profile", async () => {
    const phone: CandidateApplicationFact = { ...approvedName, question: "Phone number", value: "2195550123",
      jobId: null, sourceKind: "document", sourceRef: "staff-entry:reviewer:worker-request:earlier" };
    const seen = new Map([[applicationQuestionKey("Phone"), Date.parse("2026-12-02T10:00:00Z")]]);
    const pending = (facts: CandidateApplicationFact[], number = "+1 (219) 555-0123", requests = new Set<string>()) =>
      pendingReportedQuestions(candidateId, { phone: number }, facts, ["Phone"], seen, new Map(), [], requests);
    expect(await pending([phone])).toEqual(new Set());
    expect(await pending([{ ...phone, sourceKind: "profile", sourceRef: "phone" }])).toEqual(new Set());
    expect(await pending([])).toEqual(new Set(["Phone"]));
    expect(await pending([phone], undefined, new Set(["earlier"]))).toEqual(new Set(["Phone"]));
    expect(await pending([phone], "+1 (219) 555-0124")).toEqual(new Set(["Phone"]));
    expect(await pending([phone], "+44 2195550123")).toEqual(new Set(["Phone"]));
    expect(await pending([phone, { ...phone, id: legacyJob, question: "Phone", value: "2195550124" }])).toEqual(new Set(["Phone"]));
  });

  it("retains authority, context and conflicts when a newer report repeats a prior approval", async () => {
    const label = "First Name";
    const fact: CandidateApplicationFact = {
      ...approvedName, question: label, jobId: null, section: "Contact", valueKind: "text", disposition: "known",
      value: "Sample", reviewState: "approved", sourceKind: "candidate_attested", sourceRef: "verified",
    };
    const check = (update: Partial<CandidateApplicationFact>, extra: CandidateApplicationFact[] = []) => {
      const row = { ...fact, ...update };
      const observed = new Map([[applicationQuestionKey(row.question), Date.parse("2026-12-02T10:00:00Z")]]);
      return pendingReportedQuestions(candidateId, { name: "Sample Applicant" }, [row, ...extra], [row.question], observed, new Map(), []);
    };
    expect(await check({})).toEqual(new Set());
    expect(await check({ question:"Full name", value:"Sample Applicant", sourceKind:"profile", sourceRef:"name" })).toEqual(new Set());
    for (const change of [
      {jobId:legacyJob}, {reviewState:"revoked"}, {reviewState:"draft"}, {candidateId:"other"},
      {expiresAt:"2001-01-01T00:00:00Z"}, {sourceKind:"document",sourceRef:"unverified"},
      {disposition:"declined", value:null}, {disposition:"unknown", value:null}, {value:"NA"},
      {question:"Full name", value:"Old Name", sourceKind:"profile", sourceRef:"name"},
      {question:"Full name", value:"Old Name"}, {question:"How many years of experience do you have?"},
      {question:"Which tools will you use in this role?"}, {question:"Do you require sponsorship for this employer?"},
      {question:"I agree to the terms"}, {question:"Can you commute?"}, {question:"Which software have you used?",valueKind:"option"},
    ] as const) {
      expect(await check(change)).toEqual(new Set(["question" in change ? change.question : label]));
    }
    expect(await check({}, [{...fact,id:legacyJob,value:"Alternate"}])).toEqual(new Set([label]));
    expect(await check({}, [{...fact,revision:2,reviewState:"revoked"}])).toEqual(new Set([label]));
  });

  it("reuses fresh exact text and boolean choices without equating NA, N/A and Not applicable", async () => {
    const label = "Which tool did you use?";
    const key = applicationQuestionKey(label);
    const fresh: CandidateApplicationFact = {
      ...approvedName, question: label, jobId: null, section: "Screening", valueKind: "text", disposition: "known",
      value: "NA", reviewState: "approved", sourceKind: "candidate_attested", sourceRef: "verified",
    };
    const observed = new Map([[key, Date.parse(fresh.reviewedAt!) - 1]]);
    const pending = (fact: Partial<CandidateApplicationFact>, choices: string[], ambiguousChoices?: string[]) =>
      pendingReportedQuestions(candidateId, {}, [{ ...fresh, ...fact }], [label], observed,
        new Map([[key, { question: label, choices, ambiguousChoices }]]), []);
    for (const value of ["NA", "N/A", "Not applicable"]) {
      const options = ["NA", "N/A", "Not applicable", "Unknown", "Not available", "Decline"];
      expect(await pending({ value }, options)).toEqual(new Set());
      expect(await pending({ value }, options.filter(option => option !== value))).toEqual(new Set([label]));
      expect(await pending({ value }, options, [value])).toEqual(new Set([label]));
    }
    expect(await pending({ value: false, valueKind: "boolean" }, ["Yes", "No"])).toEqual(new Set());
    expect(await pending({ value: true, valueKind: "boolean" }, ["Yes", "No"])).toEqual(new Set());
    expect(await pending({ value: "NA" }, ["NA", " na "])).toEqual(new Set([label]));
    for (const blocked of [
      { disposition: "declined", value: null }, { disposition: "unknown", value: null }, { value: " " },
      { jobId: legacyJob }, { reviewedAt: "2026-01-01T00:00:00Z" }, { reviewState: "draft" },
      { candidateId: "another" }, { expiresAt: "2025-01-01T00:00:00Z" },
    ] as const) {
      expect(await pending(blocked, ["NA", "N/A", "Not applicable"])).toEqual(new Set([label]));
    }
  });

  it("keeps contradictory choices pending and accepts either verified correction without repeating the other", async () => {
    const status = "Do you hold a current, active DoD or IC security clearance? Note: Confirm.";
    const level = "If you hold an active DOD or IC security clearance, what level?";
    const labels = [status, level];
    const at = new Map(labels.map(q => [applicationQuestionKey(q), Date.parse("2026-12-15T12:00:00Z")]));
    const choices = new Map(labels.map((question, i) => [applicationQuestionKey(question),
      {question, choices: i ? ["Secret", "None"] : ["Yes", "No"]}]));
    function check(values: string[], fresh: number[]) {
      const facts: CandidateApplicationFact[] = labels.map((question, i) => ({
        ...approvedName, id: i ? legacyJob : requestedJob, question, jobId: null, section: "Screening",
        valueKind: "option", disposition: "known", value: values[i], reviewState: "approved",
        sourceKind: "document", sourceRef: "staff-entry:test",
        reviewedAt: fresh.includes(i) ? "2026-12-15T12:01:00Z" : approvedName.reviewedAt,
      }));
      return pendingReportedQuestions(candidateId, {}, facts, labels, at, choices, []);
    }
    expect(await check(["Yes","None"], [0,1])).toEqual(new Set(labels));
    expect(await check(["No","Secret"], [0])).toEqual(new Set(labels));
    expect(await check(["No","None"], [0])).toEqual(new Set());
    expect(await check(["Yes","Secret"], [1])).toEqual(new Set());
    expect(await check(["Yes","Secret"], [])).toEqual(new Set(labels));
    expect(await check(["Yes","Top Secret"], [0])).toEqual(new Set([level]));
  });
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.query.mockResolvedValue([approvedName]);
    mocks.queryOne.mockResolvedValue({ name: "Sample Applicant" });
  });

  it("revalidates a duration against current aliases including blocked and conflicting evidence", async () => {
    const fact = { ...approvedName, section: "Screening", question: "Years of professional experience with Civil 3D",
      sourceKind: "document", sourceRef: "verified", value: 2.5, valueKind: "decimal", revision: 4 };
    const alias = { ...fact, id: legacyJob, question: "How many months have you used Civil 3D professionally?", value: 12 };
    const getSource = () => getCurrentApprovedAnswerMatcherSource(candidateId, requestedJob, "candidate_fact", fact.id);
    const facts = (rows: object[]) => mocks.query.mockImplementation((sql: string) =>
      sql.includes("global_application_answers") ? [] : rows);
    facts([fact, { ...alias, question: "Months of professional experience with AutoCAD" }]);
    expect(await getSource()).toEqual({ question: fact.question, value: 2.5, valueKind: "decimal", revision: 4 });
    for (const extra of [alias, { ...alias, disposition: "declined", value: null },
      { ...alias, reviewState: "draft" }, { ...alias, expiresAt: "2000-01-01T00:00:00Z" }]) {
      facts([fact, extra]);
      expect(await getSource()).toBeNull();
    }
    facts([{ ...fact, revision: 5, value: 3 }]);
    mocks.query.mockResolvedValueOnce([fact]);
    expect(await getSource()).toBeNull();
  });

  it("loads the candidate's legacy facts without filtering them to the requested job", async () => {
    await expect(listCandidateApplicationFacts(candidateId, requestedJob)).resolves.toMatchObject([approvedName]);
    const [statement, values] = mocks.query.mock.calls[0];
    expect(values).toEqual([candidateId]);
    expect(statement).not.toContain('WHERE "jobId"');
    expect(statement).toContain("WHERE candidate_id = $1");
  });

  it("marks a referral source or role ability approved for all jobs, and not one approved for another job", async () => {
    const serve = (row: object) => mocks.query.mockImplementation((sql: string) => sql.includes("global_application_answers") ? [] : [row]);
    const read = () => getApprovedApplicationAnswers(candidateId, requestedJob, undefined, "leased_ats_preparation");
    for (const [question, value] of [["How did you hear about us?", "LinkedIn"],
      ["Can you perform all of the essential functions of this role with or without reasonable accommodations?", "Yes"]]) {
      const record = { ...approvedName, jobId: null, section: "Screening", question, sourceKind: "document",
        sourceRef: "staff-entry:reviewer:worker-request:prior", valueKind: "text", value };
      serve(record);
      expect((await read()).evidence[question]?.candidateWide).toBe(true);
      for (const changes of [{ jobId: legacyJob }, { jobId: requestedJob }, { sourceRef: "tailored.summary" }]) {
        serve({ ...record, ...changes });
        expect((await read()).evidence[question]?.candidateWide).toBeUndefined();
      }
    }
  });

  it("proves only the current, exact candidate-wide authorization declaration to leased ATS preparation", async () => {
    const question = "Are you legally authorized to work in the United States?";
    const value = "I am authorized to work in the United States for any employer";
    const record = { ...approvedName, revision: 8, jobId: null, section: "Screening", question,
      sourceKind: "document", sourceRef: "staff-entry:reviewer:worker-request:prior", valueKind: "option", value };
    const serve = (...rows: object[]) => mocks.query.mockImplementation((sql: string) =>
      sql.includes("global_application_answers") ? [] : rows);
    const read = () => getApprovedApplicationAnswers(candidateId, requestedJob, undefined, "leased_ats_preparation");
    serve(record);
    expect((await read()).evidence[question]).toEqual({
      factId: record.id, revision: 8, sourceRef: "document:" + record.sourceRef, candidateWide: true,
    });
    expect((await getApprovedApplicationAnswers(candidateId, requestedJob)).evidence[question])
      .not.toHaveProperty("candidateWide");
    serve({ ...record, sourceKind: "candidate_attested", sourceRef: "candidate" });
    expect((await read()).evidence[question]?.candidateWide).toBe(true);
    for (const changes of [
      { jobId: legacyJob }, { jobId: requestedJob }, { jobId: undefined }, { candidateId: legacyJob },
      { question: question.toLowerCase() }, { question: "Can you perform all essential functions of this job?" },
      { value: "Yes" }, { value: value + "." }, { sourceRef: "tailored.summary" }, { reviewState: "draft" },
      { disposition: "declined", value: null }, { reviewState: "revoked" }, { expiresAt: "2000-01-01T00:00:00Z" },
      { reviewedBy: null }, { reviewedAt: null },
    ]) {
      serve({ ...record, ...changes });
      expect(Object.values((await read()).evidence).some(proof => proof.candidateWide)).toBe(false);
    }
    for (const other of [{ value: "No" }, { jobId: legacyJob }, { reviewState: "draft" }]) {
      serve(record, { ...record, id: legacyJob, ...other });
      expect((await read()).evidence[question]?.candidateWide).toBeUndefined();
    }
  });

  it("provides the worker's canonical contact label with the existing approval evidence", async () => {
    const result = await getApprovedApplicationAnswers(candidateId, requestedJob);
    expect(result.answers).toEqual({ "Full name": "Sample Applicant" });
    expect(result.evidence["Full name"]).toEqual({ factId: approvedName.id, revision: 1, sourceRef: "profile:name" });
    expect(result.blocked).toEqual([]);
    expect(mocks.query).toHaveBeenCalledWith(expect.any(String), [candidateId]);
  });

  it("withholds a previously approved profile fact after the profile value changes", async () => {
    mocks.queryOne.mockResolvedValue({ name: "New Name" });
    const result = await getApprovedApplicationAnswers(candidateId, requestedJob, ["Full name"]);
    expect(result.answers).toEqual({});
    expect(result.blocked).toEqual([{ question: "Full name", reason: "unreviewed" }]);
  });

  it("uses an exact normalized global answer when no candidate-local fact exists", async () => {
    mocks.query.mockImplementation((statement: string) => statement.includes("global_application_answers")
      ? [{ id: "global-1", question: "What is the standard interview format?", questionKey: "what is the standard interview format?", valueKind: "text", value: "Video", sourceRef: "staff-entry", revision: 2, state: "active", updatedAt: "2026-11-18T00:00:00.000Z" }]
      : []);
    const question = "What is the standard interview format?";
    const result = await getApprovedApplicationAnswers(candidateId, requestedJob, [question]);
    expect(result.answers).toEqual({ [question]: "Video" });
    expect(result.evidence[question]).toMatchObject({ factId: "global-1", revision: 2, sourceRef: "global_application_answer" });
    expect(result.blocked).toEqual([]);
  });

  it("does not use a global answer when the candidate has a local unknown fact", async () => {
    const localUnknown = { ...approvedName, question: "What is the standard interview format?", sourceKind: "document", sourceRef: "test", reviewedBy: "reviewer", disposition: "unknown", value: null, reviewState: "approved" };
    mocks.query.mockImplementation((statement: string) => statement.includes("global_application_answers")
      ? [{ id: "global-1", question: "What is the standard interview format?", questionKey: "what is the standard interview format?", valueKind: "text", value: "Video", sourceRef: "staff-entry", revision: 1, state: "active", updatedAt: "2026-11-18T00:00:00.000Z" }]
      : [localUnknown]);
    const result = await getApprovedApplicationAnswers(candidateId, requestedJob, ["What is the standard interview format?"]);
    expect(result.answers).toEqual({});
    expect(result.blocked).toEqual([{ question: "What is the standard interview format?", reason: "unknown" }]);
  });
});
