import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { NextRequest } from "next/server";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, params: unknown[]) => (await db.pool!.query(sql, params)).rows[0] ?? null,
  execute: async (sql: string, params: unknown[]) => db.pool!.query(sql, params),
}));

import { POST } from "@/app/api/extension/v1/easy-apply-rechecks/route";
import { EXTENSION_SCOPES } from "@/lib/extensionAuth";
import { easyApplyProjectionSql, recordCapturedApplyRoute } from "@/server/repositories/jobEasyApplyRepository";
import { RECHECK_RATE_LIMIT_REASON, recordEasyApplyRecheck } from "@/server/services/jobEasyApplyRecheckService";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const linkedIn = "https://www.linkedin.com";
const indeed = "https://www.indeed.com";
const glassdoor = "https://www.glassdoor.com";
const posting = `${linkedIn}/jobs/view/123456/`;
const otherPosting = `${indeed}/viewjob?jk=0123456789abcdef`;
const claim = { action: "claim", origins: [linkedIn] };
const validToken = "recheck-" + randomUUID();
const otherToken = "recheck-" + randomUUID();
const captureToken = "capture-" + randomUUID();
const boundToken = "bound-" + randomUUID();

describe.skipIf(!url)("Easy Apply recheck route and lease in PostgreSQL", () => {
  const schema = `easy_apply_recheck_${randomUUID().replaceAll("-", "")}`;
  const owner = randomUUID();
  const keyId = randomUUID();
  const linkedinId = randomUUID();
  const indeedId = randomUUID();
  let client: Client | undefined;

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use the disposable loopback PostgreSQL database");
    client = new Client({ connectionString: url });
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY, is_active boolean);
      CREATE TABLE jobs(id uuid PRIMARY KEY, posted_at date, apply_url text, source_url text,
        source text, is_active boolean DEFAULT true, created_at timestamptz DEFAULT now());
      CREATE TABLE applications(job_id uuid, candidate_id uuid, status text, application_stage text, source_type text);
      CREATE INDEX applications_job_idx ON applications(job_id);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY, key_hash text, label text,
        scopes text[], candidate_id uuid, owner_user_id uuid, revoked_at timestamptz, last_used_at timestamptz);`);
    for (const migration of ["159_job_easy_apply_checks.sql", "160_easy_apply_original_posting_age.sql", "161_easy_apply_rechecks.sql"]) {
      const sql = await readFile(`sql/neon_fixes/${migration}`, "utf8");
      await client.query(sql.replaceAll("public.", `${schema}.`));
    }
    const indexes = await readFile("sql/neon_fixes/162_easy_apply_discovery_indexes.sql", "utf8");
    for (const statement of indexes.replaceAll("public.", `${schema}.`).split(";").filter(statement=>statement.trim())) {
      await client.query(statement);
    }
    await client.query(await readFile("sql/neon_fixes/189_job_platform_registry.sql", "utf8"));
    await client.query(await readFile("sql/neon_fixes/191_job_application_routes.sql", "utf8"));
    await client.query("INSERT INTO profiles VALUES ($1, true)", [owner]);
    for (const [token, id, scope, candidate] of [
      [validToken, keyId, EXTENSION_SCOPES.easyApplyRecheck, null],
      [otherToken, randomUUID(), EXTENSION_SCOPES.easyApplyRecheck, null],
      [captureToken, randomUUID(), EXTENSION_SCOPES.jobCapture, null],
      [boundToken, randomUUID(), EXTENSION_SCOPES.easyApplyRecheck, randomUUID()],
    ]) {
      await client.query(`INSERT INTO extension_api_keys VALUES ($1,$2,'fixture',ARRAY[$3],$4,$5,NULL,NULL)`,
        [id, createHash("sha256").update(token!).digest("hex"), scope, candidate, owner]);
    }
    await client.query(`INSERT INTO jobs(id,posted_at,apply_url,source_url)
      VALUES ($1,NULL,$2,NULL), ($3,current_date-100,$4,NULL), ($5,NULL,$6,$2)`,
    [linkedinId, posting + "?trk=tracking", indeedId, otherPosting, randomUUID(), "https://employer.invalid/apply"]);
    db.pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed}`);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.pool?.end();
    if (client) {
      await client.query("ROLLBACK");
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await client.end();
    }
  });

  function post(body: unknown, token = validToken) {
    return POST(new NextRequest("https://talentos.test/api/extension/v1/easy-apply-rechecks", {
      method: "POST",
      headers: { "content-type": "application/json", "X-TalentOS-Client": "test", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }));
  }

  it("gates reads and writes on explicit configuration and a dedicated key", async () => {
    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "false");
    expect((await post(claim)).status).toBe(503);
    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "true");
    expect((await post(claim, captureToken)).status).toBe(403);
    expect((await post(claim, boundToken)).status).toBe(403);
    expect((await post({ ...claim, origins: [linkedIn + "/"] })).status).toBe(400);
    expect((await post({ ...claim, origins: ["https://www.glassdoor.com"] })).status).toBe(403);
    expect((await post({ ...claim, origins: ["https://www.linkedin.com.example.invalid"] })).status).toBe(400);
  });

  it("leases an undated exact posting once and accepts native evidence only from its owner", async () => {
    const pair = await Promise.all([post(claim), post(claim, otherToken)]);
    const responses = await Promise.all(pair.map(response => response.json()));
    expect(pair.map(response => response.status)).toEqual([200, 200]);
    const winner = responses.findIndex(response => response.checks.length === 1);
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(responses[1 - winner].checks).toEqual([]);
    const [check] = responses[winner].checks;
    expect(check).toMatchObject({ jobId: linkedinId, postingKey: "linkedin:123456", postingUrl: posting });
    const tokens = [validToken, otherToken];
    const report = { action: "report", jobId: check.jobId, leaseId: check.leaseId,
      postingKey: check.postingKey, mode: "native", reason: "native_easy_apply_visible" };
    expect((await post(report, tokens[1 - winner])).status).toBe(409);
    expect((await post({ ...report, postingKey: "linkedin:999999" }, tokens[winner])).status).toBe(409);
    expect(await (await post(report, tokens[winner])).json()).toEqual({ accepted: true, tagSaved: true });
    expect((await post(report, tokens[winner])).status).toBe(409);
    expect((await (await post(claim)).json()).checks).toEqual([]);
    const { rows } = await client!.query(`SELECT posted_at, ${easyApplyProjectionSql()} AS badge FROM jobs j WHERE id=$1`, [linkedinId]);
    expect(rows).toEqual([{ posted_at: null, badge: { platform: "linkedin", mode: "native", checkedAt: expect.any(String) } }]);
  });

  it("defers unknown results and preserves a staff observation made after the claim", async () => {
    const indeedClaim = { ...claim, origins: [indeed] };
    const [first] = (await (await post(indeedClaim)).json()).checks;
    expect(first).toMatchObject({ jobId: indeedId, postingUrl: otherPosting, postingKey: "indeed:0123456789abcdef" });
    const report = { action: "report", jobId: first.jobId, leaseId: first.leaseId, postingKey: first.postingKey };
    expect(await (await post({ ...report, mode: "unknown", reason: "posting_sign_in_required" })).json())
      .toEqual({ accepted: true, tagSaved: false });
    expect((await client!.query(`SELECT count(*)::int AS count FROM job_easy_apply_checks WHERE job_id=$1`, [indeedId])).rows[0].count).toBe(0);
    expect((await (await post(indeedClaim)).json()).checks).toEqual([]);
    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1", [indeedId]);
    const [retry] = (await (await post(indeedClaim)).json()).checks;
    await recordCapturedApplyRoute(indeedId, owner, { mode: "external", postingUrl: otherPosting }, [otherPosting]);
    await client!.query("UPDATE job_easy_apply_checks SET checked_at=now()-interval '1 hour' WHERE job_id=$1",[indeedId]);
    expect(await (await post({ ...report, leaseId: retry.leaseId, mode: "native" })).json())
      .toEqual({ accepted: true, tagSaved: false });
    const { rows } = await client!.query(`SELECT mode, checked_by_user_id FROM job_easy_apply_checks WHERE job_id=$1`, [indeedId]);
    expect(rows).toEqual([{ mode: "external", checked_by_user_id: owner }]);
  });

  it("declines an observation after the job's application route changes", async () => {
    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1", [indeedId]);
    const [before] = (await (await post({ ...claim, origins: [indeed] })).json()).checks;
    await client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [indeedId, "https://employer.invalid/other"]);
    expect((await post({ action: "report", jobId: before.jobId, leaseId: before.leaseId,
      postingKey: before.postingKey, mode: "native" })).status).toBe(409);
  });

  it("defers a rate-limited posting without spending a retry or publishing a classification", async () => {
    const jobId = randomUUID();
    const postingKey = "linkedin:123789";
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES ($1,$2)", [jobId, `${linkedIn}/jobs/view/123789/`]);
    await client!.query("INSERT INTO job_easy_apply_rechecks(job_id,posting_key,origin,attempts) VALUES($1,$2,$3,2)", [jobId, postingKey, linkedIn]);
    const state = async () => (await client!.query(`SELECT attempts,lease_id,last_mode,
      extract(epoch FROM next_check_at - last_checked_at)::int AS delay,
      (SELECT count(*)::int FROM job_easy_apply_checks WHERE job_id=q.job_id) AS observations
      FROM job_easy_apply_rechecks q WHERE q.job_id=$1`, [jobId])).rows[0];

    const [check] = (await (await post(claim)).json()).checks;
    const report = { action: "report", jobId, leaseId: check.leaseId, postingKey, mode: "unknown", reason: "posting_rate_limited" };
    expect(await state()).toMatchObject({ attempts: 2, lease_id: check.leaseId });
    for (const invalid of [{ ...report, retryAfterSeconds: -1 }, { ...report, retryAfterSeconds: 86401 },
      { ...report, retryAfterSeconds: "900" }, { ...report, mode: "native" },
      { ...report, reason: "posting_sign_in_required", retryAfterSeconds: 900 }]) expect((await post(invalid)).status).toBe(400);
    expect((await post({ ...report, retryAfterSeconds: 900 }, otherToken)).status).toBe(409);
    expect(await (await post({ ...report, retryAfterSeconds: 900 })).json()).toEqual({ accepted: true, tagSaved: false, retryAfterSeconds: 900 });
    expect(await state()).toEqual({ attempts: 2, lease_id: null, last_mode: "unknown", delay: 900, observations: 0 });
    expect((await (await post(claim)).json()).checks).toEqual([]);

    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1", [jobId]);
    const [retry] = (await (await post(claim)).json()).checks;
    expect(await (await post({ ...report, leaseId: retry.leaseId })).json()).toEqual({ accepted: true, tagSaved: false, retryAfterSeconds: 300 });
    expect(await state()).toMatchObject({ attempts: 2, delay: 300 });

    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1", [jobId]);
    const [observation] = (await (await post(claim)).json()).checks;
    expect(await (await post({ ...report, leaseId: observation.leaseId, reason: "posting_sign_in_required" })).json())
      .toEqual({ accepted: true, tagSaved: false });
    expect(await state()).toMatchObject({ attempts: 3, delay: 86400 });
  });

  it("discovers only origins configured by TalentOS even when a verifier advertises more", async () => {
    const liJob = randomUUID(), indeedJob = randomUUID();
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES ($1,$2),($3,$4)",
      [liJob, `${linkedIn}/jobs/view/123900/`, indeedJob, `${indeed}/viewjob?jk=acd056789abcdef1`]);
    await client!.query("UPDATE job_easy_apply_recheck_scan SET after_job_id=NULL,next_scan_at=now()");
    vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", linkedIn);
    try {
      const [leased] = (await (await post({ ...claim, origins: [indeed, linkedIn] })).json()).checks;
      expect(leased).toMatchObject({ jobId: liJob, postingKey: "linkedin:123900" });
      expect((await client!.query("SELECT job_id FROM job_easy_apply_rechecks WHERE job_id=ANY($1::uuid[])", [[liJob, indeedJob]])).rows)
        .toEqual([{ job_id: liJob }]);
    } finally {
      vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed}`);
    }
  });

  it("leases only the selected job outside the regular discovery order and honors contention and cooldown", async () => {
    const jobId = randomUUID(), olderId = randomUUID();
    const selectedUrl = `${linkedIn}/jobs/view/123901/`;
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES ($1,$2),($3,$4)",
      [jobId, selectedUrl, olderId, `${linkedIn}/jobs/view/123902/`]);
    await client!.query(`INSERT INTO job_easy_apply_rechecks(job_id,posting_key,origin,next_check_at)
      VALUES($1,'linkedin:123902',$2,now()-interval '7 days')`, [olderId, linkedIn]);
    const scanBefore = (await client!.query("SELECT * FROM job_easy_apply_recheck_scan")).rows;
    const selected = { ...claim, action: "claim_job", jobId };
    for (const invalid of [undefined, null, "J#123901", "", [jobId]]) expect((await post({ ...selected, jobId: invalid })).status).toBe(400);
    expect((await post({ ...claim, jobId })).status).toBe(400);
    expect((await (await post({ ...selected, jobId: randomUUID() })).json()).checks).toEqual([]);

    const pair = await Promise.all([post(selected), post(selected, otherToken)]);
    expect(pair.map(response => response.status)).toEqual([200, 200]);
    const claims = await Promise.all(pair.map(response => response.json()));
    const winner = claims.findIndex(response => response.checks.length === 1);
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(claims[1 - winner].checks).toEqual([]);
    const [lease] = claims[winner].checks;
    expect(lease).toMatchObject({ jobId, postingUrl: selectedUrl, postingKey: "linkedin:123901" });
    expect((await client!.query("SELECT lease_id FROM job_easy_apply_rechecks WHERE job_id=$1", [olderId])).rows).toEqual([{ lease_id: null }]);
    expect((await client!.query("SELECT * FROM job_easy_apply_recheck_scan")).rows).toEqual(scanBefore);

    const tokens = [validToken, otherToken];
    const report = { action: "report", jobId, leaseId: lease.leaseId, postingKey: lease.postingKey,
      mode: "unknown", reason: "posting_rate_limited", retryAfterSeconds: 900 };
    expect((await post(report, tokens[1 - winner])).status).toBe(409);
    expect(await (await post(report, tokens[winner])).json()).toEqual({ accepted: true, tagSaved: false, retryAfterSeconds: 900 });
    expect((await (await post(selected)).json()).checks).toEqual([]);
    expect((await (await post(claim)).json()).checks).toEqual([]);
    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1",[jobId]);
    expect((await (await post(claim)).json()).checks).toMatchObject([{ jobId: olderId }]);
  });

  it("keeps exact claims within the current posting and preserves newer verified route evidence", async () => {
    const jobId = randomUUID(), outsideId = randomUUID();
    const oldUrl = `${linkedIn}/jobs/view/123903/`, newUrl = `${linkedIn}/jobs/view/123904/`;
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES ($1,$2),($3,$4)", [jobId, oldUrl, outsideId, otherPosting]);
    const selected = { ...claim, action: "claim_job", jobId };
    expect((await (await post({ ...selected, jobId: outsideId })).json()).checks).toEqual([]);
    const [oldLease] = (await (await post(selected)).json()).checks;
    await client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [jobId, newUrl]);
    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now(),attempts=2 WHERE job_id=$1", [jobId]);
    expect((await (await post(selected)).json()).checks).toEqual([]);
    const report = { action: "report", jobId, leaseId: oldLease.leaseId, postingKey: oldLease.postingKey, mode: "closed" };
    expect((await post(report)).status).toBe(409);

    await client!.query("UPDATE job_easy_apply_rechecks SET lease_expires_at=now() WHERE job_id=$1", [jobId]);
    const [newLease] = (await (await post(selected)).json()).checks;
    expect(newLease).toMatchObject({ jobId, postingUrl: newUrl, postingKey: "linkedin:123904" });
    expect((await client!.query("SELECT attempts FROM job_easy_apply_rechecks WHERE job_id=$1", [jobId])).rows).toEqual([{ attempts: 0 }]);
    await recordCapturedApplyRoute(jobId, owner, { mode: "native", postingUrl: newUrl }, [newUrl]);
    expect(await (await post({ ...report, leaseId: newLease.leaseId, postingKey: newLease.postingKey })).json())
      .toEqual({ accepted: true, tagSaved: false });
    await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1", [jobId]);
    expect((await (await post(selected)).json()).checks).toEqual([]);
    expect((await client!.query("SELECT posting_key,mode,checked_by_user_id FROM job_easy_apply_checks WHERE job_id=$1", [jobId])).rows)
      .toEqual([{ posting_key: "linkedin:123904", mode: "native", checked_by_user_id: owner }]);
  });

  it("preserves an exact native tag recorded during a lease even with an earlier transaction timestamp", async () => {
    const jobId = randomUUID();
    const postingUrl = `${linkedIn}/jobs/view/123905/`;
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES ($1,$2)", [jobId, postingUrl]);
    const selected = { ...claim, action: "claim_job", jobId };
    const [lease] = (await (await post(selected)).json()).checks;
    expect(lease).toMatchObject({ jobId, postingKey: "linkedin:123905" });

    expect(await recordCapturedApplyRoute(jobId, owner, { mode: "native", postingUrl }, [postingUrl]))
      .toMatchObject({ applyRouteRecorded: true, applyRoute: { mode: "native" } });
    // now() reflects when the capture transaction began, which may precede a
    // concurrently established recheck lease even though the capture committed later.
    await client!.query(`UPDATE job_easy_apply_checks e SET checked_at=q.lease_started_at-interval '1 second'
      FROM job_easy_apply_rechecks q WHERE e.job_id=$1 AND q.job_id=e.job_id`, [jobId]);
    const report = { action: "report", jobId, leaseId: lease.leaseId, postingKey: lease.postingKey, mode: "closed" };
    expect(await (await post(report)).json()).toEqual({ accepted: true, tagSaved: false });
    expect((await client!.query("SELECT mode,checked_by_user_id FROM job_easy_apply_checks WHERE job_id=$1", [jobId])).rows)
      .toEqual([{ mode: "native", checked_by_user_id: owner }]);
    expect((await (await post(selected)).json()).checks).toEqual([]);
  });

  it("discovers recent TalentOS additions and older candidate tickets across all stages", async () => {
    const candidate = randomUUID();
    const fixtures = [
      { id: randomUUID(), posting: "123910", age: 71, active: true, eligible: true },
      { id: randomUUID(), posting: "123911", age: 360, active: true, stage: "ready_for_application", status: "in_progress", eligible: true },
      { id: randomUUID(), posting: "123912", age: 360, active: true, status: "replied", eligible: true },
      { id: randomUUID(), posting: "123913", age: 73, active: true, eligible: false },
      { id: randomUUID(), posting: "123914", age: 300, active: true, stage: "applied", status: "in_progress", eligible: true },
      { id: randomUUID(), posting: "123915", age: 300, active: true, status: "rejected", eligible: true },
      { id: randomUUID(), posting: "123916", age: 300, active: true, stage: "withdrawn", status: "assigned", eligible: true },
      { id: randomUUID(), posting: "123917", age: 420, active: true, stage: "ready_for_review", status: "in_progress", source: "custom_interview", eligible: false },
      { id: randomUUID(), posting: "123918", age: 1, active: false, stage: "ready_for_review", status: "in_progress", eligible: false },
      { id: randomUUID(), posting: "123919", age: -1, active: true, eligible: false },
    ];
    for (const row of fixtures) {
      // The new TalentOS job can have an old posting date and vice versa.
      await client!.query(`INSERT INTO jobs(id,posted_at,apply_url,is_active,created_at)
        VALUES($1,CASE WHEN $4 <= 72 THEN current_date-365 ELSE current_date END,$2,$3,now()-make_interval(hours=>$4))`,
      [row.id, `${linkedIn}/jobs/view/${row.posting}/`, row.active, row.age]);
      if (row.status) await client!.query("INSERT INTO applications(job_id,candidate_id,status,application_stage,source_type) VALUES($1,$2,$3,$4,$5)",
        [row.id, candidate, row.status, row.stage ?? null, row.source ?? null]);
    }
    const olderUnlogged = fixtures[3];
    await client!.query(`INSERT INTO job_easy_apply_rechecks(job_id,posting_key,origin,next_check_at)
      VALUES($1,$2,$3,now()-interval '1 year')`, [olderUnlogged.id, `linkedin:${olderUnlogged.posting}`, linkedIn]);
    await client!.query("UPDATE job_easy_apply_recheck_scan SET after_job_id=NULL,next_scan_at=now()");
    const [oldestEligible] = (await (await post(claim)).json()).checks;
    expect(oldestEligible.jobId).not.toBe(olderUnlogged.id);
    const stored = (await client!.query("SELECT job_id,lease_id FROM job_easy_apply_rechecks WHERE job_id=ANY($1::uuid[])",
      [fixtures.map(row => row.id)])).rows;
    expect(stored.map(row => row.job_id).sort()).toEqual([...fixtures.filter(row => row.eligible).map(row => row.id), olderUnlogged.id].sort());
    expect(stored.find(row => row.job_id === olderUnlogged.id)).toEqual({ job_id: olderUnlogged.id, lease_id: null });
    for (const row of fixtures.filter(row => !row.eligible)) {
      expect((await (await post({ ...claim, action: "claim_job", jobId: row.id })).json()).checks).toEqual([]);
    }
    for (const row of fixtures.filter(row => row.eligible && row.age > 72)) {
      await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now(),lease_expires_at=NULL WHERE job_id=$1", [row.id]);
      expect((await (await post({ ...claim, action: "claim_job", jobId: row.id })).json()).checks)
        .toMatchObject([{ jobId: row.id }]);
    }
  });

  it("accepts valid evidence from a lease after the posting leaves the eligibility window", async () => {
    const jobId = randomUUID();
    await client!.query("INSERT INTO jobs(id,apply_url,created_at) VALUES($1,$2,now()-interval '71 hours')",
      [jobId, `${linkedIn}/jobs/view/123920/`]);
    const selected = { ...claim, action: "claim_job", jobId };
    const [lease] = (await (await post(selected)).json()).checks;
    await client!.query("UPDATE jobs SET created_at=now()-interval '73 hours' WHERE id=$1", [jobId]);
    expect(await (await post({ action: "report", jobId, leaseId: lease.leaseId, postingKey: lease.postingKey, mode: "native" })).json())
      .toEqual({ accepted: true, tagSaved: true });
    expect((await (await post(selected)).json()).checks).toEqual([]);
    expect((await client!.query(`SELECT ${easyApplyProjectionSql()} AS badge FROM jobs j WHERE id=$1`, [jobId])).rows)
      .toEqual([{ badge: { platform: "linkedin", mode: "native", checkedAt: expect.any(String) } }]);
  });

  it("discovers source-only additions immediately and gives first checks priority over old retries", async () => {
    const newest = "00000000-0000-4000-8000-000000000001";
    const retryJob = randomUUID();
    const recentUrl = `${glassdoor}/job-listing/developer?jl=1000000001`;
    await client!.query(`INSERT INTO jobs(id,posted_at,source_url,created_at) VALUES
      ($1,current_date-365,$2,now()),($3,current_date-1,$4,now()-interval '5 hours')`,
      [newest,recentUrl,retryJob,`${glassdoor}/job-listing/developer?jl=1000000002`]);
    // Simulate an earlier UUID sweep far past the freshly added row and an
    // existing due retry from another job on the same origin.
    await client!.query("UPDATE job_easy_apply_recheck_scan SET after_job_id='ffffffff-ffff-ffff-ffff-ffffffffffff',next_scan_at=now()");
    await client!.query(`INSERT INTO job_easy_apply_rechecks(job_id,posting_key,origin,next_check_at,attempts,last_mode,last_checked_at)
      VALUES($1,'glassdoor:1000000002',$2,now()-interval '1 day',1,'unknown',now()-interval '2 days')`, [retryJob,glassdoor]);
    vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed},${glassdoor}`);
    try {
      const [lease] = (await (await post({ ...claim, origins: [glassdoor] })).json()).checks;
      expect(lease).toMatchObject({ jobId: newest, postingKey: "glassdoor:1000000001", postingUrl: recentUrl });
      expect(await (await post({ action: "report", jobId: newest, leaseId: lease.leaseId, postingKey: lease.postingKey,
        mode: "native", reason: "native_easy_apply_visible" })).json()).toEqual({ accepted: true, tagSaved: true });
      expect((await (await post({ ...claim, origins: [glassdoor] })).json()).checks).toMatchObject([{ jobId: retryJob }]);
    } finally {
      vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed}`);
    }
  });

  it("shares a site's reported cooldown across automatic verifiers while other sites still claim work", async () => {
    const secondOrigin = "https://www.indeed.co.uk";
    const limited = randomUUID(), sameOrigin = randomUUID(), otherOrigin = randomUUID();
    await client!.query("INSERT INTO jobs(id,apply_url) VALUES($1,$2),($3,$4),($5,$6)", [
      limited,`${linkedIn}/jobs/view/123931/`,sameOrigin,`${linkedIn}/jobs/view/123932/`,
      otherOrigin,`${secondOrigin}/viewjob?jk=890156789abcdef1`,
    ]);
    vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed},${secondOrigin}`);
    try {
      const [lease] = (await (await post({ ...claim, action: "claim_job", jobId: limited })).json()).checks;
      expect((await post({ action:"report",jobId:limited,leaseId:lease.leaseId,postingKey:lease.postingKey,
        mode:"unknown",reason:"posting_rate_limited",retryAfterSeconds:900 })).status).toBe(200);
      await client!.query("UPDATE job_easy_apply_recheck_scan SET next_scan_at=now()");
      const [otherLease] = (await (await post({ ...claim, origins:[linkedIn,secondOrigin] }, otherToken)).json()).checks;
      expect(otherLease).toMatchObject({ jobId: otherOrigin, postingKey:"indeed:890156789abcdef1" });
      expect((await (await post(claim,otherToken)).json()).checks).toEqual([]);
      expect((await (await post({ ...claim, action:"claim_job", jobId:sameOrigin },otherToken)).json()).checks).toEqual([]);
      expect((await client!.query("SELECT lease_id FROM job_easy_apply_rechecks WHERE job_id=$1",[sameOrigin])).rows).toEqual([{lease_id:null}]);

      await client!.query("UPDATE job_easy_apply_rechecks SET next_check_at=now() WHERE job_id=$1",[limited]);
      expect((await (await post(claim,otherToken)).json()).checks).toHaveLength(1);
    } finally {
      vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed}`);
    }
  });

  it("rediscovers a changed saved posting once its earlier lease expires", async () => {
    const simplyHired = "https://www.simplyhired.com";
    const jobId = randomUUID();
    const oldKey = "A".repeat(54), newKey = "B".repeat(54);
    await client!.query("INSERT INTO jobs(id,source_url) VALUES($1,$2)",[jobId,`${simplyHired}/job/${oldKey}`]);
    vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", simplyHired);
    try {
      const first = { ...claim, action:"claim_job", jobId, origins:[simplyHired] };
      const [oldLease] = (await (await post(first)).json()).checks;
      expect(oldLease).toMatchObject({ jobId, postingKey:`simplyhired:${oldKey}` });
      await client!.query("UPDATE jobs SET source_url=$2 WHERE id=$1",[jobId,`${simplyHired}/job/${newKey}`]);
      await client!.query("UPDATE job_easy_apply_recheck_scan SET next_scan_at=now()");
      const normal = { ...claim, origins:[simplyHired] };
      expect((await (await post(normal,otherToken)).json()).checks).toEqual([]);
      expect((await client!.query("SELECT lease_id FROM job_easy_apply_rechecks WHERE job_id=$1",[jobId])).rows)
        .toEqual([{ lease_id:oldLease.leaseId }]);
      expect((await post({ action:"report",jobId,leaseId:oldLease.leaseId,postingKey:oldLease.postingKey,mode:"native" })).status).toBe(409);
      await client!.query("UPDATE job_easy_apply_rechecks SET lease_expires_at=now() WHERE job_id=$1",[jobId]);
      await client!.query("UPDATE job_easy_apply_recheck_scan SET next_scan_at=now()");
      const [newLease] = (await (await post(normal,otherToken)).json()).checks;
      expect(newLease).toMatchObject({ jobId, postingKey:`simplyhired:${newKey}` });
      expect(await (await post({ action:"report",jobId,leaseId:newLease.leaseId,postingKey:newLease.postingKey,mode:"native" },otherToken)).json())
        .toEqual({ accepted:true,tagSaved:true });
    } finally {
      vi.stubEnv("EASY_APPLY_RECHECK_ALLOWED_ORIGINS", `${linkedIn},${indeed}`);
    }
  });

  it("writes trusted native route evidence only under an owned current lease and handles route-mode rate limits", async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", "true");
    const jobId = randomUUID();
    const exactPosting = `${linkedIn}/jobs/view/765432/`;
    await client!.query("INSERT INTO jobs(id,source_url,apply_url) VALUES ($1,$2,$2)", [jobId, exactPosting]);
    const [check] = (await (await post({ ...claim, action: "claim_job", jobId })).json()).checks;
    expect(check).toMatchObject({ jobId, postingKey: "linkedin:765432", postingUrl: exactPosting });
    const saved = await recordEasyApplyRecheck(keyId, { jobId, leaseId: check.leaseId, postingKey: check.postingKey,
      mode: "native", reason: "verified_native_form_on_posting", observationMethod: "verified_native_form_on_posting",
      evidenceSource: "background_verifier" }, [linkedIn]);
    expect(saved).toMatchObject({ accepted: true, tagSaved: true, routeRecorded: true, routeOutcome: "accepted", destinationStatus: "verified" });
    expect((await client!.query("SELECT route_kind,destination_status,observation_method,evidence_source FROM job_application_routes WHERE job_id=$1", [jobId])).rows)
      .toEqual([{ route_kind: "board_native", destination_status: "verified", observation_method: "verified_native_form_on_posting", evidence_source: "background_verifier" }]);

    const stale = await recordEasyApplyRecheck(keyId, { jobId, leaseId: randomUUID(), postingKey: check.postingKey,
      mode: "external", reason: "external_apply_link", observationMethod: "route_unresolved", evidenceSource: "background_verifier" }, [linkedIn]);
    expect(stale.accepted).toBe(false);
    expect((await client!.query("SELECT route_kind,destination_status FROM job_application_routes WHERE job_id=$1", [jobId])).rows)
      .toEqual([{ route_kind: "board_native", destination_status: "verified" }]);

    const limitedJob = randomUUID();
    await client!.query("INSERT INTO jobs(id,source_url,apply_url) VALUES ($1,$2,$2)", [limitedJob, `${linkedIn}/jobs/view/765433/`]);
    const [limited] = (await (await post({ ...claim, action: "claim_job", jobId: limitedJob })).json()).checks;
    await expect(recordEasyApplyRecheck(keyId, { jobId: limitedJob, leaseId: limited.leaseId, postingKey: limited.postingKey,
      mode: "unknown", reason: RECHECK_RATE_LIMIT_REASON, retryAfterSeconds: 90 }, [linkedIn]))
      .resolves.toMatchObject({ accepted: true, retryAfterSeconds: 90 });
    expect((await client!.query("SELECT count(*)::int AS count FROM job_application_routes WHERE job_id=$1", [limitedJob])).rows[0].count).toBe(0);
  });
});
