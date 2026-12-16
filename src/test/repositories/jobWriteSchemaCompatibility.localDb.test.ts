import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkJobDuplicate: vi.fn(), checkJobDuplicatesBatch: vi.fn(), recordJobIdentities: vi.fn(),
  checkContentDuplicate: vi.fn(), checkContentDuplicatesBatch: vi.fn(), recordDuplicateForReview: vi.fn(),
}));

vi.mock("@/server/services/jobDuplicateGuard", () => ({
  checkJobDuplicate: mocks.checkJobDuplicate,
  checkJobDuplicatesBatch: mocks.checkJobDuplicatesBatch,
  recordJobIdentities: mocks.recordJobIdentities,
}));
vi.mock("@/server/services/jobContentDuplicateGuard", () => ({
  checkContentDuplicate: mocks.checkContentDuplicate,
  checkContentDuplicatesBatch: mocks.checkContentDuplicatesBatch,
  recordDuplicateForReview: mocks.recordDuplicateForReview,
  CONTENT_IDENTITY_MATCH_SCORE: 0.95,
  TITLE_LOCATION_MATCH_SCORE: 0.85,
}));

import { createJob, createJobs, updateJob } from "@/server/repositories/jobsRepository";

const connectionString = process.env.JOB_WRITE_COMPAT_TEST_DATABASE_URL;
let parsed: URL | null = null;
try { if (connectionString) parsed = new URL(connectionString); } catch { /* rejected below */ }
const enabled = Boolean(connectionString && parsed && ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname));
const basePool = enabled ? new Pool({ connectionString }) : null;
let schemaPool: Pool | null = null;
const suite = describe;
let schema = "";
let routeJobId = "";
let routeSourceUrl = "";

beforeEach(() => {
  vi.clearAllMocks();
  setCheck();
  mocks.checkJobDuplicatesBatch.mockImplementation(async (items: Array<Record<string, unknown>>) => items.map(() => ({ isDuplicate: false, fingerprint: null })));
  mocks.checkContentDuplicate.mockResolvedValue({ isContentDuplicate: false });
  mocks.checkContentDuplicatesBatch.mockImplementation(async (items: Array<Record<string, unknown>>) => items.map(() => ({ isContentDuplicate: false })));
});

function setCheck(jobId?: string) {
  mocks.checkJobDuplicate.mockResolvedValue(jobId
    ? { isDuplicate: true, fingerprint: "fixture-identity", existing: { id: jobId, title: "Existing fixture", company: "Fixture", location: "Remote", source_url: routeSourceUrl, apply_url: routeSourceUrl, source: "fixture", created_at: "2026-01-01T00:00:00Z" } }
    : { isDuplicate: false, fingerprint: null });
}

suite("job ingestion before and after platform/source-observation migrations (loopback PostgreSQL)", () => {
  beforeAll(async () => {
    if (!enabled || !basePool) return;
    schema = `job_write_compat_${randomUUID().replaceAll("-", "")}`;
    const client = await basePool.connect();
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}",public`);
      await client.query(`CREATE TABLE jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text,company text,location text,source text,
        source_url text,apply_url text,raw_description text,description_text text,employment_type text,
        posted_at timestamptz,salary_range text,notes text,is_active boolean DEFAULT true,
        apply_link_fingerprint text,content_identity_key text,title_location_key text
      )`);
      const isolatedUrl = new URL(connectionString!);
      isolatedUrl.searchParams.set("options", `-csearch_path=${schema},public`);
      vi.stubEnv("DATABASE_URL", isolatedUrl.toString());
      schemaPool = new Pool({ connectionString: isolatedUrl.toString() });
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
      vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", "false");
    } finally { client.release(); }
  }, 30000);

  afterAll(async () => {
    await schemaPool?.end();
    if (schema && basePool) await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    vi.unstubAllEnvs();
    await basePool?.end();
  });

  it.skipIf(!enabled)("keeps creates, duplicate captures, batch inserts, and source edits working before schema 189/191", async () => {
    setCheck();
    mocks.checkJobDuplicatesBatch.mockImplementation(async (items: Array<Record<string, unknown>>) => items.map(() => ({ isDuplicate: false, fingerprint: null })));
    mocks.checkContentDuplicate.mockResolvedValue({ isContentDuplicate: false });
    mocks.checkContentDuplicatesBatch.mockImplementation(async (items: Array<Record<string, unknown>>) => items.map(() => ({ isContentDuplicate: false })));

    const first = await createJob({ title: "Legacy insert", source: "extension", source_url: "https://jobs.lever.co/acme/01234567-89ab-cdef-0123-456789abcdef" });
    expect(first.status).toBe("created");
    if (first.status !== "created") return;
    expect(first.sourceObservationId).toBeUndefined();
    const inserted = await schemaPool!.query("SELECT id,to_jsonb(j)->>'listing_platform_id' AS listing_platform_id FROM jobs j WHERE id=$1", [first.job.id]);
    expect(inserted.rows[0].listing_platform_id).toBeNull();

    routeJobId = first.job.id;
    routeSourceUrl = "https://jobs.lever.co/acme/01234567-89ab-cdef-0123-456789abcdef";
    setCheck(routeJobId);
    const duplicate = await createJob({ title: "Duplicate capture", source: "extension", source_url: routeSourceUrl });
    expect(duplicate).toMatchObject({ status: "duplicate", existing: { id: routeJobId } });
    expect(duplicate.sourceObservationId).toBeUndefined();

    setCheck();
    const batch = await createJobs([{ title: "Batch one", source: "crawler", source_url: "https://jobs.lever.co/acme/11234567-89ab-cdef-0123-456789abcdef" },
      { title: "Batch two", source: "crawler", source_url: "https://jobs.lever.co/acme/21234567-89ab-cdef-0123-456789abcdef" }]);
    expect(batch.inserted).toHaveLength(2);

    await expect(updateJob(routeJobId, { source: "manual correction", source_url: "https://jobs.ashbyhq.com/acme/654321" })).resolves.toMatchObject({
      id: routeJobId, source: "manual correction", source_url: "https://jobs.ashbyhq.com/acme/654321",
    });
    const legacyObservationTables = await schemaPool!.query("SELECT to_regclass('job_source_observations') AS relation");
    expect(legacyObservationTables.rows[0].relation).toBeNull();
  });

  it.skipIf(!enabled)("uses the 189 trigger for classification and 191 source observations even with route dispatch off", async () => {
    const client = await basePool!.connect();
    try {
      await client.query(`SET search_path TO "${schema}",public`);
      await client.query(await fs.readFile("sql/neon_fixes/189_job_platform_registry.sql", "utf8"));
      const created = await createJob({ title: "Classified insert", source: "extension",
        source_url: "https://jobs.lever.co/acme/31234567-89ab-cdef-0123-456789abcdef",
        apply_url: "https://jobs.greenhouse.io/acme/jobs/1234567" });
      expect(created.status).toBe("created");
      if (created.status !== "created") return;
      const classified = await schemaPool!.query("SELECT listing_platform_id,listing_platform_status,application_platform_id FROM jobs WHERE id=$1", [created.job.id]);
      expect(classified.rows[0]).toMatchObject({ listing_platform_id: "lever", listing_platform_status: "known", application_platform_id: "greenhouse" });
      const updated = await updateJob(created.job.id, { source: "extension-import", source_url: "https://www.indeed.com/viewjob?jk=0123456789abcdef" });
      expect(updated).toMatchObject({ listing_platform_id: "indeed", listing_platform_status: "known" });
      expect(created.sourceObservationId).toBeUndefined();

      const migration191 = await fs.readFile("sql/neon_fixes/191_job_application_routes.sql", "utf8");
      await client.query(`CREATE OR REPLACE FUNCTION job_easy_apply_posting_key(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$`);
      const postingFunctionStart = migration191.indexOf("CREATE OR REPLACE FUNCTION job_application_posting_key");
      const sourceTableStart = migration191.indexOf("CREATE TABLE IF NOT EXISTS job_source_observations", postingFunctionStart);
      const routeTableStart = migration191.indexOf("CREATE TABLE IF NOT EXISTS job_application_routes", sourceTableStart);
      const sourceCaptureStart = migration191.indexOf("DROP TRIGGER IF EXISTS jobs_capture_source_observation", routeTableStart);
      const reconcileStart = migration191.indexOf("CREATE OR REPLACE FUNCTION reconcile_job_platform_source", sourceCaptureStart);
      expect([postingFunctionStart, sourceTableStart, routeTableStart, sourceCaptureStart, reconcileStart].every(index => index >= 0)).toBe(true);
      await client.query(migration191.slice(postingFunctionStart, routeTableStart));
      await client.query(migration191.slice(sourceCaptureStart, reconcileStart));

      const sourceUrl = "https://jobs.lever.co/acme/41234567-89ab-cdef-0123-456789abcdef";
      setCheck();
      const verified = await createJob({ title: "Verified capture", source: "extension", source_url: sourceUrl }, { sourcePageVerified: true });
      expect(verified.status).toBe("created");
      if (verified.status !== "created") return;
      expect(verified.sourceObservationId).toBeTruthy();
      const observation = await schemaPool!.query(`SELECT source_page_verified,observation_count,source_platform_id,source_channel
        FROM job_source_observations WHERE job_id=$1`, [verified.job.id]);
      expect(observation.rows).toEqual([{ source_page_verified: true, observation_count: 1, source_platform_id: "lever", source_channel: "extension" }]);

      setCheck(verified.job.id);
      const duplicate = await createJob({ title: "Recaptured verified capture", source: "extension", source_url: sourceUrl }, { sourcePageVerified: true });
      expect(duplicate).toMatchObject({ status: "duplicate", sourceObservationId: verified.sourceObservationId });
      const counts = await schemaPool!.query("SELECT observation_count,source_page_verified FROM job_source_observations WHERE job_id=$1", [verified.job.id]);
      expect(counts.rows[0]).toEqual({ observation_count: 2, source_page_verified: true });

      const batchSourceUrl = "https://jobs.lever.co/acme/51234567-89ab-cdef-0123-456789abcdef";
      mocks.checkJobDuplicatesBatch.mockResolvedValue([{ isDuplicate: false, fingerprint: null },
        { isDuplicate: true, fingerprint: "fixture-identity", existing: { id: verified.job.id, title: "Verified capture", company: null,
          location: null, source_url: sourceUrl, apply_url: null, source: "extension", created_at: "2026-01-01T00:00:00Z" } }]);
      const batched = await createJobs([{ title: "Trigger batch insert", source: "crawler", source_url: batchSourceUrl },
        { title: "Trigger batch duplicate", source: "crawler", source_url: sourceUrl }]);
      expect(batched.inserted).toHaveLength(1);
      expect(batched.duplicates).toHaveLength(1);
      const batchRows = await schemaPool!.query("SELECT source_platform_id FROM job_source_observations WHERE source_url=$1", [batchSourceUrl]);
      expect(batchRows.rows).toEqual([{ source_platform_id: "lever" }]);
      const duplicateRows = await schemaPool!.query("SELECT observation_count FROM job_source_observations WHERE job_id=$1 AND source_url_hash=md5($2)", [verified.job.id, sourceUrl]);
      expect(duplicateRows.rows[0].observation_count).toBe(3);
      expect(process.env.JOB_APPLICATION_ROUTES_ENABLED).toBe("false");
      expect(process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED).toBe("false");
    } finally { client.release(); }
  });
});
