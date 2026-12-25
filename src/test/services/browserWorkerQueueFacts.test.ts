import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAutomationControlCache } from "@/server/services/automationControls";
import { getBoundPreparationAnswers, getBrowserQueueFacts, savedRelocation, savedSelfIdentification, savedWorkHistory } from "@/server/services/browserWorkerQueueService";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const approved = vi.hoisted(() => vi.fn());
const accountEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/services/candidateApplicationFactsService", () => ({ getApprovedApplicationAnswers: approved }));
vi.mock("@/server/services/candidateAccountEmail", () => ({ approvedLoginEmail: accountEmail }));

const requestId = "10000000-0000-4000-8000-000000000001";
const candidateId = "10000000-0000-4000-8000-000000000002";
const applicationId = "10000000-0000-4000-8000-000000000003";
const origin = "https://job-boards.greenhouse.io";
const jobUrl = origin + "/fixture/jobs/123";
const site = { origin, portal: "greenhouse" };
const job = {
  id: requestId, queue_lane: "ai_apply", candidate_id: candidateId, application_id: applicationId,
  job_id: "10000000-0000-4000-8000-000000000004", job_url: jobUrl,
  browser_policy: { kind: "ats_preparation", ...site, jobUrl },
};
const facts = { answers: {}, evidence: {}, blocked: [] };
const source = {
  resumeVersionId: "10000000-0000-4000-8000-000000000005",
  pdfHash: "f".repeat(64), profile: null, resume: null,
};

function readFacts(linkedinCandidate?: string, method = "GET") {
  return getBrowserQueueFacts(new Request("https://talentos.test/api/browser-worker/v3/jobs/" + requestId + "/facts", {
    method,
    headers: { Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64),
      ...(linkedinCandidate && { "X-TalentOS-Resume-LinkedIn-Candidate": linkedinCandidate }) },
  }), requestId);
}

function controls(enabled: boolean, paused: boolean) {
  db.query.mockImplementation(async (text: string) => {
    if (text.includes("to_regclass")) return [{ controls: "automation_controls", pilots: null }];
    if (text.includes("FROM automation_controls")) return [
      { key: "ats_preparation", enabled }, { key: "ai_apply_pause_all", enabled: paused },
    ];
    throw new Error("Unexpected control query");
  });
}

describe("ATS worker facts on a fresh server instance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearAutomationControlCache();
    for (const [key, value] of Object.entries({
      BROWSER_WORKER_QUEUE_ENABLED: "true", AI_APPLY_QUEUE_ENABLED: "true", AI_APPLY_ROLLOUT: "pilot",
      AI_APPLY_PILOT_CANDIDATE_IDS: candidateId, AI_APPLY_PILOT_APPLICATION_IDS: applicationId,
      AI_APPLY_ATS_PREPARATION_ENABLED: "true", AI_APPLY_ATS_PREPARATION_SITES: JSON.stringify([site]),
    })) vi.stubEnv(key, value);
    controls(true, false);
    db.queryOne.mockImplementation(async (sql: string) => sql.includes('AS "resumeVersionId"') ? source : job);
    approved.mockResolvedValue(facts);
    accountEmail.mockResolvedValue("candidate@example.test");
  });
  afterEach(() => {
    clearAutomationControlCache();
    vi.unstubAllEnvs();
  });

  it("waits for the enabled controls before evaluating a pinned route and rechecks the lease", async () => {
    await expect(readFacts()).resolves.toEqual({ ...facts, accountEmail: "candidate@example.test" });
    expect(approved).toHaveBeenCalledWith(candidateId, job.job_id, undefined, "leased_ats_preparation");
    expect(accountEmail).toHaveBeenCalledWith(candidateId);
    expect(db.queryOne).toHaveBeenCalledTimes(3);
    expect(db.queryOne.mock.calls[0][0]).toContain(applicationId);
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("omits accountEmail when the active candidate has no valid profile email", async () => {
    accountEmail.mockResolvedValue(null);
    await expect(readFacts()).resolves.toEqual(facts);
  });

  it("limits the selected résumé LinkedIn fallback to a matching opt-in on an authenticated leased ATS facts read",async()=>{
    const linkedin="https://www.linkedin.com/in/synthetic-user";
    const selected={ ...source,profile:{linkedin_url:null},resume:{header:{linkedin}} };
    db.queryOne.mockImplementation(async (sql:string)=>sql.includes('AS "resumeVersionId"') ? selected : job);
    accountEmail.mockResolvedValue(null);
    for (const scope of [undefined,applicationId,"*",candidateId+","+applicationId]) {
      await expect(readFacts(scope)).resolves.toEqual(facts);
    }
    await expect(readFacts(candidateId,"POST")).resolves.toEqual(facts);
    await expect(readFacts(candidateId)).resolves.toMatchObject({answers:{"LinkedIn URL":linkedin},
      evidence:{"LinkedIn URL":{sourceRef:"document:tailored.header.linkedin"}}});
    for (const status of ["prepared","needs_human"] as const) {
      await expect(getBoundPreparationAnswers(requestId,applicationId,candidateId,job.job_id,status,candidateId))
        .resolves.toEqual(facts);
      expect(approved).toHaveBeenLastCalledWith(candidateId,job.job_id);
    }
    await expect(getBoundPreparationAnswers(requestId,applicationId,candidateId,job.job_id,"leased")).resolves.toEqual(facts);
    db.queryOne.mockResolvedValueOnce(job).mockResolvedValueOnce(selected).mockResolvedValueOnce(null);
    await expect(readFacts(candidateId)).rejects.toMatchObject({status:409});
  });

  it("sends the profile's own voluntary answers only to a worker that asks, and says when none are saved", async () => {
    accountEmail.mockResolvedValue(null);
    const ask = () => getBrowserQueueFacts(new Request("https://talentos.test/api/browser-worker/v3/jobs/" + requestId + "/facts", {
      headers: { Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64),
        "X-TalentOS-Self-Identification": "v1" },
    }), requestId);
    await expect(readFacts()).resolves.toEqual(facts);
    expect(db.queryOne.mock.calls.every(([sql]) => !sql.includes("eeo_"))).toBe(true);
    await expect(ask()).resolves.toEqual({ ...facts, selfIdentification: {}, relocation: { preference: "" } });
    expect(db.queryOne.mock.calls.some(([sql]) => sql.includes("to_jsonb(c)->'eeo_disability'"))).toBe(true);
    db.queryOne.mockImplementation(async (sql: string) => sql.includes('AS "resumeVersionId"') ? { ...source, jobLocation: " Austin, TX " } : job);
    await expect(ask()).resolves.toMatchObject({ jobLocation: "Austin, TX" });
    await expect(readFacts()).resolves.not.toHaveProperty("jobLocation");
    const roles = { ...source, jobCompany: " Example Robotics ", resume: { experience: [{ company: "Sample Labs" }] },
      baseRoles: [[{ company: "Sample Labs" }, { company: "Fixture Inc" }], null] };
    db.queryOne.mockImplementation(async (sql: string) => sql.includes('AS "resumeVersionId"') ? roles : job);
    await expect(ask()).resolves.toMatchObject({ workHistory: { company: "Example Robotics", employers: ["Sample Labs", "Fixture Inc"] } });
    await expect(readFacts()).resolves.not.toHaveProperty("workHistory");
    expect(savedSelfIdentification({ gender: " Option A ", race: "Asian (Not Hispanic or Latino)", veteran: null, disability: "" }))
      .toEqual({ gender: "Option A", race: "Asian (Not Hispanic or Latino)", hispanicLatino: "No" });
    expect(savedSelfIdentification({ race: "Asian" })).toEqual({ race: "Asian" });
    for (const status of ["prepared", "needs_human"] as const) {
      await expect(getBoundPreparationAnswers(requestId, applicationId, candidateId, job.job_id, status, null, true))
        .resolves.toEqual(facts);
    }
  });

  it("sends no work history when a role has no employer name, or there is nothing to compare", () => {
    const resume = { experience: [{ company: "Sample Labs" }] };
    expect(savedWorkHistory("Example Robotics", resume, null)).toEqual({ company: "Example Robotics", employers: ["Sample Labs"] });
    for (const [company, own, base] of [["", resume, null], [null, resume, null], ["Example Robotics", { experience: [] }, null],
      ["Example Robotics", {}, null], ["Example Robotics", { experience: [{ title: "Engineer" }] }, null],
      ["Example Robotics", resume, [[{ company: " " }]]]] as const) expect(savedWorkHistory(company, own, base)).toBeUndefined();
  });

  it("sends the saved relocation preference with the leased form, and never a shortened one", () => {
    expect(savedRelocation({ open: true, preferred: " Chicago, IL ", location: "Remote" }))
      .toEqual({ open: true, preference: "Chicago, IL; Remote" });
    expect(savedRelocation({ open: null, preferred: ["Anywhere in the US", ""], location: null }))
      .toEqual({ preference: "Anywhere in the US" });
    expect(savedRelocation(null)).toEqual({ preference: "" });
    expect(savedRelocation({ open: true, preferred: "Texas ".repeat(120) })).toEqual({ open: false, preference: "" });
  });

  it("does not expose accountEmail on non-AI-Apply leases", async () => {
    db.queryOne.mockResolvedValue({ ...job, queue_lane: "linkedin", browser_policy: null });
    await expect(readFacts()).resolves.toEqual(facts);
    expect(approved).toHaveBeenCalledWith(candidateId, job.job_id);
    expect(accountEmail).not.toHaveBeenCalled();
  });

  it.each([[true, true], [false, false]])("rejects an inactive route (enabled=%s, paused=%s)", async (enabled, paused) => {
    controls(enabled, paused);
    await expect(readFacts()).rejects.toMatchObject({ status: 409 });
    expect(approved).not.toHaveBeenCalled();
  });

  it("withholds the answers if the lease expires during the read", async () => {
    db.queryOne.mockResolvedValueOnce(job).mockResolvedValueOnce(source).mockResolvedValueOnce(null);
    await expect(readFacts()).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Lease expired") });
    expect(approved).toHaveBeenCalledOnce();
  });

  it("resolves only this candidate’s overview and the exact selected document under the active lease", async () => {
    db.queryOne.mockResolvedValueOnce(job).mockResolvedValueOnce({
      ...source, profile: { verified_skills: ["CAD"] },
      resume: { education: [{ degree: "BSc", school: "North University" }] },
    });
    await expect(readFacts()).resolves.toMatchObject({
      answers: { Degree: "BSc", School: "North University", Skills: "CAD" },
      evidence: { Degree: { sourceRef: "document:tailored.degree" } },
    });
    const [sql, values] = db.queryOne.mock.calls[1];
    expect(values).toEqual([requestId, applicationId, candidateId, job.job_id]);
    for (const clause of [
      "q.id=$1::uuid", "q.application_id=$2::uuid", "q.candidate_id=$3::uuid", "q.job_id=$4::uuid",
      "q.status = 'leased' AND q.lease_expires_at > now()", "q.queue_lane='ai_apply'",
      "q.browser_policy->>'kind'='ats_preparation'", "v.id = a.tailored_resume_version_id",
      "v.candidate_id = a.candidate_id", "v.status = 'approved'", "x.id = q.export_id",
      "v.id = q.resume_version_id", "x.content_sha256 = q.content_sha256", "x.file_size_bytes = q.byte_length",
      "= q.resume_revision", "to_jsonb(c)->'linkedin_url'", "to_jsonb(c)->'github_url'", "to_jsonb(c)->'portfolio_url'",
      'AS "sameJobRevisions"', "prior.application_id = q.application_id", "prior.candidate_id = q.candidate_id",
      "prior.job_id = q.job_id", "prior.job_url = q.job_url", "prior.job_version = q.job_version",
    ]) expect(sql).toContain(clause);
    expect(sql).not.toContain("base_resumes");
  });

  it.each([null, { ...source, pdfHash: "bad" }, { ...source, resumeVersionId: null }])(
    "fails closed if the selected approved PDF binding is lost", async row => {
      db.queryOne.mockResolvedValueOnce(job).mockResolvedValueOnce(row);
      await expect(readFacts()).rejects.toMatchObject({ status: 409 });
    },
  );

  it("only permits an outbox read on the latest matching needs-human question report", async () => {
    await expect(getBoundPreparationAnswers(requestId, applicationId, candidateId, job.job_id, "needs_human"))
      .resolves.toEqual(facts);
    const [sql, values] = db.queryOne.mock.calls[0];
    expect(sql).toContain("q.status = 'needs_human'");
    expect(sql).toContain("q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')");
    expect(sql).toContain("latest.application_id = q.application_id ORDER BY latest.created_at DESC, latest.id DESC");
    expect(values).toEqual([requestId, applicationId, candidateId, job.job_id]);
  });

  it("restricts professional excerpts to server-side drafting for the bound stopped ticket", async () => {
    const quote = "Built GIS tools for field teams.";
    const row = { ...source, resume: { experience: [{ title: "Engineer", bullets: [{ text: quote }] }], skills: ["GIS"] } };
    db.queryOne.mockImplementation(async (sql: string) => sql.includes('AS "resumeVersionId"') ? row : job);
    const pending = await getBoundPreparationAnswers(requestId, applicationId, candidateId, job.job_id, "needs_human");
    expect(pending.workExcerpts).toEqual({ candidateId, lines: [quote] });
    expect(JSON.stringify(pending.answers)).not.toContain(quote);
    expect(JSON.stringify(await readFacts())).not.toContain(quote);
    expect(JSON.stringify(await getBoundPreparationAnswers(requestId, applicationId, candidateId, job.job_id, "prepared")))
      .not.toContain(quote);
  });

  it("preserves the original approved-only manual worker path", async () => {
    db.queryOne.mockResolvedValue({ ...job, queue_lane: "manual", browser_policy: null });
    await expect(readFacts()).resolves.toEqual(facts);
    expect(db.queryOne).toHaveBeenCalledTimes(2);
    expect(approved).toHaveBeenCalledOnce();
  });
});
