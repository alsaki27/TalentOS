import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, params: unknown[]) => (await db.client!.query(sql, params)).rows[0] ?? null,
}));

import { easyApplyProjectionSql, fastPostingKeySql, nativeEasyApplySql, recordCapturedApplyRoute } from "@/server/repositories/jobEasyApplyRepository";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("verified job application routes in PostgreSQL", () => {
  const schema = `easy_apply_fixture_${randomUUID().replaceAll("-", "")}`;
  const actor = randomUUID();
  const job = randomUUID();
  const linkedIn = "https://www.linkedin.com/jobs/view/123456/";
  const linkedInAlias = "https://uk.linkedin.com/jobs/view/analyst-123456?refId=example";
  const otherLinkedIn = "https://www.linkedin.com/jobs/view/456789/";
  const indeed = "https://www.indeed.com/viewjob?jk=ABCDEF0123456789";

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("A disposable loopback PostgreSQL database is required");
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY, is_active boolean);
      CREATE TABLE jobs(id uuid PRIMARY KEY, posted_at date, apply_url text, source_url text, is_active boolean NOT NULL DEFAULT true);`);
    await db.client.query(await readFile("sql/neon_fixes/159_job_easy_apply_checks.sql", "utf8"));
    const ageMigration = await readFile("sql/neon_fixes/160_easy_apply_original_posting_age.sql", "utf8");
    await db.client.query(ageMigration.replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    await db.client.query("INSERT INTO profiles VALUES ($1, true)", [actor]);
    await db.client.query("INSERT INTO jobs VALUES ($1, current_date, $2, $3)", [job, linkedIn, indeed]);
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db.client) {
      await db.client.query("ROLLBACK");
      await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.client.end();
    }
  });

  function readCheck(jobId = job) {
    return db.client!.query(`SELECT ${easyApplyProjectionSql()} AS check_value FROM jobs j WHERE id = $1`, [jobId])
      .then(result => result.rows[0]?.check_value);
  }

  it("uses the platform and posting ID without ambiguous parameters or unrelated URLs", async () => {
    const cases = [linkedIn, linkedInAlias, indeed, "https://ca.indeed.com/m/viewjob/?jk=abcdef0123456789#saved",
      "https://www.glassdoor.com/job-listing/senior-data-analyst-JV_IC123.htm?src=example&jl=12345678",
      "https://www.glassdoor.co.uk/job-listing/analyst?jl=12345678&jl=9",
      "https://linkedin.com.example.org/jobs/view/123456/", "https://www.linkedin.com/jobs/search/?currentJobId=123456",
      "https://www.indeed.com/jobs?jk=ABCDEF0123456789", "https://www.indeed.com/viewjob?jk=ABCDEF0123456789&jk=other"];
    const result = await db.client!.query("SELECT job_easy_apply_posting_key(url) AS key FROM unnest($1::text[]) AS captured(url)", [cases]);
    expect(result.rows.map(row => row.key)).toEqual(["linkedin:123456", "linkedin:123456", "indeed:abcdef0123456789",
      "indeed:abcdef0123456789", "glassdoor:12345678", null, null, null, null, null]);
  });

  it("gives queue scans the same posting key as the database function", async () => {
    const base = "https://www.linkedin.com/jobs/view/";
    const urls = [linkedIn, linkedInAlias, indeed, `${base}123#saved`, `${base}123?`, `${base}a/123`, `${base}-123`,
      `${base}123456789012345678901`, `${base}a-123456789012345678901`, `${base}12 3`, `${base}123?x y`, `${base}123?x\ty`,
      `${base}a\nb-123`, `${base}123?${"a".repeat(2100)}`, "https://WWW.LinkedIn.com/jobs/view/123",
      "https://www.linkedin.com:443/jobs/view/123", "http://www.linkedin.com/jobs/view/123",
      "https://abcd.linkedin.com/jobs/view/123", "https://linkedin.com.example.org/jobs/view/123", "", null];
    const { rows } = await db.client!.query(`SELECT j.apply_url AS url, ${fastPostingKeySql("j")} AS fast,
      job_easy_apply_posting_key(nullif(btrim(j.apply_url), '')) AS expected
      FROM (SELECT url AS apply_url, NULL::text AS source_url FROM unnest($1::text[]) AS listed(url)) j`, [urls]);
    expect(rows).toHaveLength(urls.length);
    expect(rows.filter(row => row.expected)).not.toHaveLength(0);
    for (const row of rows) expect(row.fast, String(row.url)).toBe(row.expected);
  });

  it("lists a job as Easy Apply only for an active job's current native check", async () => {
    const id = randomUUID();
    const listed = async () => (await db.client!.query(
      `SELECT ${nativeEasyApplySql()} AS native, (${easyApplyProjectionSql()}->>'mode') = 'native' AS projected FROM jobs j WHERE id = $1`, [id])).rows[0];
    await db.client!.query("INSERT INTO jobs VALUES ($1, current_date, $2, NULL)", [id, otherLinkedIn]);
    expect((await listed()).native).toBe(false);
    await recordCapturedApplyRoute(id, actor, { mode: "native", postingUrl: otherLinkedIn }, [otherLinkedIn]);
    expect(await listed()).toEqual({ native: true, projected: true });
    await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [id, linkedIn]);
    expect((await listed()).native).toBe(false);
    await db.client!.query("UPDATE jobs SET apply_url=$2, is_active=false WHERE id=$1", [id, otherLinkedIn]);
    expect((await listed()).native).toBe(false);
  });

  it("stores only staff observations bound to an exact submitted posting and hides other routes", async () => {
    await expect(recordCapturedApplyRoute(job, null, { mode: "native", postingUrl: linkedIn }, [linkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(job, actor, { mode: "native", postingUrl: otherLinkedIn }, [linkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(job, actor, { mode: "native", postingUrl: linkedInAlias }, [linkedIn]))
      .resolves.toMatchObject({ applyRouteRecorded: true, applyRoute: { platform: "linkedin", mode: "native", checkedAt: expect.any(String) } });
    await expect(readCheck()).resolves.toMatchObject({ platform: "linkedin", mode: "native" });
    await expect(recordCapturedApplyRoute(job, actor, { mode: "external", postingUrl: indeed }, [indeed]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(readCheck()).resolves.toMatchObject({ platform: "linkedin", mode: "native" });
    await recordCapturedApplyRoute(job, actor, { mode: "closed", postingUrl: linkedIn }, [linkedIn]);
    await expect(readCheck()).resolves.toMatchObject({ platform: "linkedin", mode: "closed" });
    await db.client!.query("UPDATE jobs SET apply_url = '', source_url = $2 WHERE id = $1", [job, indeed]);
    await expect(readCheck()).resolves.toBeNull();
    await expect(recordCapturedApplyRoute(job, actor, { mode: "external", postingUrl: indeed }, [indeed]))
      .resolves.toMatchObject({ applyRouteRecorded: true });
    await expect(readCheck()).resolves.toMatchObject({ platform: "indeed", mode: "external" });
    await db.client!.query("UPDATE jobs SET apply_url = $2 WHERE id = $1", [job, otherLinkedIn]);
    await expect(readCheck()).resolves.toBeNull();
  });

  it("verifies the case-sensitive SimplyHired posting ID and rejects other routes", async () => {
    const id = "Sh-" + "b".repeat(51);
    const posting = `https://www.simplyhired.com/job/${id}`;
    const observed = `https://simplyhired.com/job/${id}/?ref=fixture#details`;
    const differentPosting = posting.replace(id, id.toLowerCase());
    const candidates = [posting, observed, differentPosting,
      posting.replace("/job/", "/apply/"),
      posting.replace("/job/", "/search?job="),
      posting.replace("www.simplyhired.com", "www.simplyhired.com.example.org"),
      posting.replace(id, id.slice(1))];
    const result = await db.client!.query("SELECT job_easy_apply_posting_key(url) AS key FROM unnest($1::text[]) AS observed(url)", [candidates]);
    expect(result.rows.map(row => row.key)).toEqual([
      `simplyhired:${id}`, `simplyhired:${id}`, `simplyhired:${id.toLowerCase()}`, null, null, null, null,
    ]);
    const simplyHiredJob = randomUUID();
    await db.client!.query("INSERT INTO jobs VALUES ($1, current_date, $2, null)", [simplyHiredJob, posting]);
    await expect(recordCapturedApplyRoute(simplyHiredJob, actor, { mode: "native", postingUrl: differentPosting }, [posting]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(simplyHiredJob, actor, { mode: "native", postingUrl: observed }, [posting]))
      .resolves.toMatchObject({ applyRouteRecorded: true, applyRoute: { platform: "simplyhired", mode: "native" } });
    await expect(readCheck(simplyHiredJob)).resolves.toMatchObject({ platform: "simplyhired", mode: "native" });
    await db.client!.query("UPDATE jobs SET apply_url = $2 WHERE id = $1", [simplyHiredJob, differentPosting]);
    await expect(readCheck(simplyHiredJob)).resolves.toBeNull();
  });

  it.each([
    { label: "undated", postedDate: null },
    { label: "older", postedDate: "2024-04-25" },
    { label: "future dated", postedDate: "2099-01-01" },
  ])("verifies intact native routes for $label listings without altering posted dates", async ({ postedDate }) => {
    const dateJob = randomUUID();
    await db.client!.query("INSERT INTO jobs(id, posted_at, apply_url) VALUES ($1, $2, $3)", [dateJob, postedDate, linkedIn]);
    const route = { mode: "native", postingUrl: linkedInAlias };

    await expect(recordCapturedApplyRoute(dateJob, actor, route, [linkedIn]))
      .resolves.toMatchObject({ applyRouteRecorded: true, applyRoute: { platform: "linkedin", mode: "native" } });
    await expect(readCheck(dateJob)).resolves.toMatchObject({ platform: "linkedin", mode: "native" });
    const stored = await db.client!.query("SELECT posted_at::text FROM jobs WHERE id = $1", [dateJob]);
    expect(stored.rows).toEqual([{ posted_at: postedDate }]);
  });

  it("requires an active exact posting and an active observer for native evidence", async () => {
    const inactiveJob = randomUUID(), offsiteJob = randomUUID(), inactiveActor = randomUUID();
    await db.client!.query("INSERT INTO profiles VALUES ($1, false)", [inactiveActor]);
    await db.client!.query(`INSERT INTO jobs(id, apply_url, source_url, is_active)
      VALUES ($1, $3, null, false), ($2, 'https://employer.example/apply/123456', $3, true)`,
      [inactiveJob, offsiteJob, linkedIn]);
    const route = { mode: "native", postingUrl: linkedInAlias };

    await expect(recordCapturedApplyRoute(inactiveJob, actor, route, [linkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(offsiteJob, actor, route, [linkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });

    await db.client!.query("UPDATE jobs SET is_active = true WHERE id = $1", [inactiveJob]);
    await expect(recordCapturedApplyRoute(inactiveJob, inactiveActor, route, [linkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(inactiveJob, actor, route, [otherLinkedIn]))
      .resolves.toEqual({ applyRouteRecorded: false });
    await expect(recordCapturedApplyRoute(inactiveJob, actor, route, [linkedIn]))
      .resolves.toMatchObject({ applyRouteRecorded: true });
    await db.client!.query("UPDATE jobs SET is_active = false WHERE id = $1", [inactiveJob]);
    await expect(readCheck(inactiveJob)).resolves.toBeNull();
  });

  it("preserves old tags and removes a legacy age bound only when exact evidence is replaced", async () => {
    const ageJob = randomUUID();
    await db.client!.query("INSERT INTO jobs(id, apply_url) VALUES ($1, $2)", [ageJob, linkedIn]);
    await db.client!.query(`INSERT INTO job_easy_apply_checks(job_id, posting_key, mode, checked_by_user_id, checked_at,
        original_age_upper_bound_minutes)
      VALUES ($1, 'linkedin:123456', 'native', $2, now() - interval '30 days', 4320)`, [ageJob, actor]);
    await expect(readCheck(ageJob)).resolves.toMatchObject({ mode: "native", platform: "linkedin" });

    await expect(recordCapturedApplyRoute(ageJob, actor,
      { mode: "external", postingUrl: linkedIn, originalAge: "2 days ago" }, [linkedIn]))
      .resolves.toMatchObject({ applyRouteRecorded: true, applyRoute: { mode: "external" } });
    const saved = await db.client!.query(`SELECT j.posted_at, e.original_age_upper_bound_minutes
      FROM jobs j JOIN job_easy_apply_checks e ON e.job_id = j.id WHERE j.id = $1`, [ageJob]);
    expect(saved.rows).toEqual([{ posted_at: null, original_age_upper_bound_minutes: null }]);
    await expect(readCheck(ageJob)).resolves.toMatchObject({ mode: "external", platform: "linkedin" });
  });
});
