import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimBrowserQueueJob, validateBrowserQueueResult } from "@/server/services/browserWorkerQueueService";
import { queryOne } from "@/server/db/neon";
import { accountVaultKey, reservedAccountHost, reviewedLabWorkerSql, reviewedLinkedInEmployers } from "@/server/services/reviewedLinkedInEmployers";

const fake = vi.hoisted(() => ({ transaction: vi.fn(), paused: false }));
vi.mock("@/server/db/neon", () => ({
  query: vi.fn(), queryOne: vi.fn(),
  sql: () => ({ transaction: fake.transaction, query: (sql: string) => sql }),
}));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffectiveCached: () => true, isAiApplyPaused: async () => fake.paused,
  refreshAutomationSnapshot: async () => undefined, dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({
  getAiApplyNavigatorClaimContract: async () => ({}),
  getAiApplyStuckStepContract: async () => null,
}));
vi.mock("@/server/services/portalProfileResolver", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/portalProfileResolver")>(),
  resolveApprovedPortalProfile: async () => ({status:"not_enrolled"}),
}));

const origin = "https://www.linkedin.com";
const postingUrl = origin + "/jobs/view/12345";
const landingUrl = "https://employer.example.org/careers/job-12";
const ticket = randomUUID(), candidate = randomUUID(), job = randomUUID(), profile = "profile-v1";
const digest = createHash("sha256").update(JSON.stringify([ticket, candidate, job, profile, postingUrl])).digest("hex");
const policy = { kind: "ats_preparation", portal: "linkedin", origin, jobUrl: postingUrl };
const grant = (url: string | null = landingUrl) => vi.spyOn(reviewedLinkedInEmployers, "get")
  .mockImplementation(source => source === postingUrl ? { digest, landingUrl: url } : undefined);

async function claim(row = {}, request = {}) {
  fake.transaction.mockResolvedValueOnce([[{}], [{ authorized: true, deferred: false, job: {
    id: randomUUID(), status: "leased", queue_lane: "ai_apply", reviewed_employer_worker: true,
    application_id: ticket, candidate_id: candidate, job_id: job, profile_version: profile,
    job_url: postingUrl, browser_policy: policy, lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
    ...row,
  } }]]);
  return claimBrowserQueueJob(new Request("https://talent.example.org/claims", {
    headers: { Authorization: "Bearer tbwq_" + "a".repeat(64) },
  }), {
    profiles: [{ candidateId: candidate, profileRef: candidate, profileVersion: profile }],
    atsPreparationOnly: true, atsPreparationOrigins: [origin], ...request,
  });
}

describe("reviewed LinkedIn employer handoff", () => {
  beforeEach(() => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin, portal: "linkedin" }]));
    vi.stubEnv("AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF", "lab1-reviewed-v1");
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED", "false");
    fake.paused = false;
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("keeps three exact pages and one inspection-only permission, all separately pinned", () => {
    const entries = [...reviewedLinkedInEmployers];
    expect(entries.length).toBe(4);
    expect(new Set(entries.map(([, entry]) => entry.digest)).size).toBe(4);
    expect(entries.filter(([, entry]) => entry.landingUrl === null).length).toBe(1);
    const accounts = entries.filter(([, entry]) => entry.accountRoute);
    expect(accounts).toHaveLength(1);
    expect(new URL(accounts[0][1].landingUrl!).hostname).toBe("jobs.bunge.com");
    expect(accounts[0][1].accountRoute).toEqual({ version: 1, origin: "https://career5.successfactors.eu",
      tenant: "Bunge", requisition: "47732", kind: "successfactors" });
    for (const [url, entry] of entries) {
      expect(/^https:\/\/www\.linkedin\.com\/jobs\/view\/[1-9]\d*$/.test(url)).toBe(true);
      expect(/^[0-9a-f]{64}$/.test(entry.digest)).toBe(true);
      if (!entry.landingUrl) continue;
      const page = new URL(entry.landingUrl);
      expect(page.protocol === "https:" && page.pathname !== "/" && !page.port &&
        page.origin + page.pathname === entry.landingUrl).toBe(true);
    }
  });
  it("only grants account access on a signed-off draft and preserves the original handoff shape", async () => {
    const accountRoute = { version: 1, kind: "standard", origin: "https://employer.example.org",
      tenant: "Example", requisition: "567" } as const;
    const key = accountVaultKey(accountRoute);
    expect(reservedAccountHost(new URL(key))).toBe(true);
    expect(accountVaultKey({ ...accountRoute, tenant: "Other" })).not.toBe(key);
    expect(accountVaultKey({ ...accountRoute, origin: "https://other.example.org" })).not.toBe(key);
    const lookup = vi.spyOn(reviewedLinkedInEmployers, "get").mockReturnValue({ digest, landingUrl, accountRoute });
    const granted = await claim();
    expect(granted?.employerHandoff).toEqual({ version: 1, postingUrl, landingUrl, allowDraft: true });
    expect(granted?.employerAccountRoute).toEqual(accountRoute);
    expect(JSON.stringify(granted)).not.toContain(key);
    for (const patch of [{ reviewed_employer_worker: false }, { candidate_id: randomUUID() },
      { job_id: randomUUID() }, { application_id: randomUUID() }, { profile_version: "changed" },
      { resumed_from_park: true }, { application_route_id: randomUUID() }, { portal_playbook_required: true }]) {
      expect(await claim(patch)).not.toHaveProperty("employerAccountRoute");
    }
    expect(await claim({}, { atsPreparationOnly: false })).not.toHaveProperty("employerAccountRoute");
    fake.paused = true;
    expect(await claim()).not.toHaveProperty("employerAccountRoute");
    fake.paused = false;
    for (const destination of ["https://others.example.org/jobs/8", "http://employer.example.org/jobs/8",
      "https://employer.example.org/", "https://employer.example.org/jobs/8?redirect=other"]) {
      lookup.mockReturnValue({ digest, landingUrl: destination, accountRoute });
      expect(await claim()).not.toHaveProperty("employerAccountRoute");
    }
    lookup.mockReturnValue({ digest, landingUrl: null, accountRoute });
    expect(await claim()).not.toHaveProperty("employerAccountRoute");
  });
  it.each([landingUrl, null])("keeps the LinkedIn policy unchanged and scopes the landing to %s", async url => {
    grant(url);
    const result = await claim();
    expect(fake.transaction.mock.calls.at(-1)?.[0][1]).toContain(reviewedLabWorkerSql);
    expect(result).toMatchObject({ jobUrl: postingUrl, browserPolicy: policy,
      manifest: { mode: "prepare", applicationId: ticket, candidateId: candidate, profileVersion: profile },
      employerHandoff: { version: 1, postingUrl, landingUrl: url, allowDraft: !!url } });
    expect(result).not.toHaveProperty("reviewed_employer_worker");
    expect(result).not.toHaveProperty("employerAccountRoute");
    expect(result).not.toHaveProperty("preparationFormUrl");
    expect(JSON.stringify(result).includes(digest)).toBe(false);
  });
  it("never grants an unlisted ticket or follows a target supplied by the PC", async () => {
    expect(await claim()).not.toHaveProperty("employerHandoff");
    await expect(claim({}, { employerHandoff: { landingUrl } })).rejects.toMatchObject({ status: 400 });
    fake.transaction.mockReset();
  });
  it("preserves the exact legacy handoff when compatible routes and unrelated portal playbooks are enabled", async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
    vi.mocked(queryOne).mockResolvedValue({ready:true});
    grant();
    expect(await claim()).toMatchObject({employerHandoff:{version:1,postingUrl,landingUrl,allowDraft:true}});
    expect(fake.transaction.mock.calls.at(-1)?.[0][1]).toContain(reviewedLabWorkerSql);
    expect(await claim({application_route_id:randomUUID()})).not.toHaveProperty("employerHandoff");
  });
  it("fails closed for pause, mixed requests, routes, alternate policy and mistyped or absent flags", async () => {
    grant();
    for (const body of [{ atsPreparationOnly: false }, { browserSubmissionOrigins: [origin] }])
      expect(await claim({}, body)).not.toHaveProperty("employerHandoff");
    fake.paused = true;
    expect(await claim()).not.toHaveProperty("employerHandoff");
    fake.paused = false;
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
    expect(await claim()).not.toHaveProperty("employerHandoff");
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
    for (const mode of ["true", undefined]) {
      vi.stubEnv("AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF", mode);
      expect(await claim()).not.toHaveProperty("employerHandoff");
    }
  });
  it.each([
    { reviewed_employer_worker: false }, { reviewed_employer_worker: undefined }, { queue_lane: "manual" },
    { application_id: randomUUID() }, { candidate_id: randomUUID() }, { job_id: randomUUID() },
    { profile_version: "other" }, { job_url: postingUrl + "/" }, { status: "parked" },
    { portal_profile_id: randomUUID() }, { portal_playbook_required: true }, { portal_playbook_version: 1 },
    { applicationRoute: {} }, { application_route_destination_url: landingUrl }, { resumed_from_park: true },
    { browser_policy: { ...policy, kind: "linkedin_easy_apply" } },
    { browser_policy: { ...policy, portal: "public" } }, { browser_policy: { ...policy, jobUrl: landingUrl } },
  ])("omits the extra permission for a mismatched lease %j", async patch => {
    grant();
    expect(await claim(patch)).not.toHaveProperty("employerHandoff");
  });
  it("accepts only non-submission outcomes for employer holds", () => {
    const hold = { status: "needs_human", reason: "employer_consent_required" };
    expect(validateBrowserQueueResult(hold)).toMatchObject(hold);
    expect(() => validateBrowserQueueResult({ ...hold, submissionReady: true })).toThrow();
  });
});

const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
it.skipIf(!localPostgres)("checks the same authenticated lab row and rejects duplicate active labels in SQL", async () => {
  const { PGlite } = createRequire(import.meta.url)(localPostgres!);
  const db = new PGlite();
  const lab = randomUUID(), other = randomUUID(), label = "Skarion Lab - 1 VM HOST";
  const eligible = async (id = lab, hash = "fixture") => {
    const result = await db.query(`WITH changed(worker_id) AS (VALUES($2::uuid))
      SELECT jsonb_build_object('reviewed_employer_worker', ${reviewedLabWorkerSql}) AS job FROM changed`, [hash, id]);
    return result.rows[0].job.reviewed_employer_worker;
  };
  try {
    await db.query(`CREATE TABLE browser_worker_queue_workers(
      id uuid PRIMARY KEY, label text, credential_hash text, revoked_at timestamptz)`);
    await db.query(`INSERT INTO browser_worker_queue_workers VALUES
      ($1, $2, 'fixture', NULL), ($3,'Other PC','other',NULL)`, [lab, label, other]);
    expect(await eligible()).toBe(true);
    expect(await eligible(lab, "wrong")).toBe(false);
    expect(await eligible(other)).toBe(false);
    expect(await eligible(other, "other")).toBe(false);
    for (const duplicate of [label, "  " + label.toLowerCase()]) {
      await db.query("UPDATE browser_worker_queue_workers SET label=$2 WHERE id=$1", [other, duplicate]);
      expect(await eligible()).toBe(false);
    }
    await db.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1", [other]);
    expect(await eligible()).toBe(true);
    await db.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1", [lab]);
    expect(await eligible()).toBe(false);
  } finally {
    await db.close();
  }
});
