/** Disposable-local PostgreSQL check for the platform backfill write guards. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "pg";

const rawUrl = process.env.JOB_PLATFORM_BACKFILL_CHECK_DATABASE_URL;
let parsed: URL | null = null;
try { if (rawUrl) parsed = new URL(rawUrl); } catch { /* rejected below */ }
if (!parsed || !["postgres:", "postgresql:"].includes(parsed.protocol) || !["127.0.0.1", "localhost"].includes(parsed.hostname)) {
  throw new Error("Set JOB_PLATFORM_BACKFILL_CHECK_DATABASE_URL to a disposable localhost PostgreSQL database");
}

const schema = `job_platform_backfill_check_${randomUUID().replaceAll("-", "")}`;
const client = new Client({ connectionString: rawUrl });
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
function invoke(args: string[], databaseUrl: string) {
  const output = execFileSync(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"),
    resolve("scripts/backfill-job-platforms.ts"), ...args], { encoding: "utf8",
    env: { ...process.env, DATABASE_URL: databaseUrl, NEON_DATABASE_URL: databaseUrl } });
  const jsonStart = output.lastIndexOf("\n{");
  return output.slice(jsonStart >= 0 ? jsonStart + 1 : 0);
}
function expectRejected(args: string[], databaseUrl: string, reason: string) {
  try {
    invoke(args, databaseUrl);
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    if (stderr?.includes(reason)) return;
    throw error;
  }
  throw new Error(`Expected CLI invocation to reject: ${args.join(" ")}`);
}

async function main() {
  await client.connect();
  const temp = mkdtempSync(join(tmpdir(), "job-platform-backfill-check-"));
  const planPath = join(temp, "plan.json");
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);
    await client.query(`CREATE TABLE jobs(
      id uuid PRIMARY KEY,source_url text,apply_url text,source text,
      is_active boolean NOT NULL DEFAULT true
    )`);
    await client.query(readFileSync(resolve("sql/neon_fixes/189_job_platform_registry.sql"), "utf8"));
    const firstId = randomUUID(), secondId = randomUUID();
    await client.query(`INSERT INTO jobs(id,source_url,apply_url,source) VALUES
      ($1,'https://www.linkedin.com/jobs/view/24680135/','https://jobs.greenhouse.io/acme/jobs/1234567','extension'),
      ($2,'https://www.indeed.com/viewjob?jk=0123456789abcdef','https://jobs.lever.co/acme/01234567-89ab-cdef-0123-456789abcdef','extension')`,
    [firstId,secondId]);
    await client.query(`UPDATE jobs SET listing_platform_id=NULL,application_platform_id=NULL,listing_platform_source=NULL,
      listing_platform_status=NULL,listing_platform_evidence=NULL,application_platform_evidence=NULL,application_platform_status=NULL`);
    const scopedUrl = new URL(rawUrl!);
    scopedUrl.searchParams.set("options", `-csearch_path=${schema},public`);
    const databaseUrl = scopedUrl.toString();
    const dryRun = JSON.parse(invoke([`--plan=${planPath}`], databaseUrl));
    assert(dryRun.mode === "dry-run" && dryRun.planned_changes === 2, "Dry-run did not classify both fixture jobs");
    const original = await client.query("SELECT id,listing_platform_id,application_platform_id FROM jobs ORDER BY id");
    assert(original.rows.every(row => row.listing_platform_id === null && row.application_platform_id === null), "Dry-run changed stored job data");

    const digestRequired = "Writes require --expected-sha256";
    const digestMismatch = "Pinned expected SHA-256 does not match the plan";
    expectRejected([`--plan=${planPath}`,"--apply"], databaseUrl, digestRequired);
    expectRejected([`--plan=${planPath}`,"--apply","--expected-sha256="+"0".repeat(64)], databaseUrl, digestMismatch);
    const expected = `--expected-sha256=${dryRun.plan_sha256}`;
    const applyArgs = [`--plan=${planPath}`,"--apply",expected];
    const remoteTlsRequired = "Remote backfill connections require sslmode=verify-full";
    expectRejected(applyArgs,"postgresql://remote.example/talent?sslmode=require", remoteTlsRequired);
    expectRejected(applyArgs,"postgresql://remote.example/talent?sslmode=verify-full&sslmode=disable", remoteTlsRequired);
    const apply = JSON.parse(invoke([`--plan=${planPath}`,"--apply",expected], databaseUrl));
    assert(apply.applied === 2 && apply.conflicts === 0, "Pinned apply did not update both planned jobs");
    const resumed = JSON.parse(invoke([`--plan=${planPath}`,"--apply",expected], databaseUrl));
    assert(resumed.applied === 2 && resumed.conflicts === 0, "Pinned apply resume changed the result");

    await client.query("UPDATE jobs SET source_url='https://www.linkedin.com/jobs/view/24680136/' WHERE id=$1", [secondId]);
    expectRejected([`--plan=${planPath}`,"--rollback"], databaseUrl, digestRequired);
    expectRejected([`--plan=${planPath}`,"--rollback","--expected-sha256="+"f".repeat(64)], databaseUrl, digestMismatch);
    // Rollback is authorized by the pinned immutable plan, run marker, and live
    // before/after CAS checks; a URL change must remain untouched.
    const rollback = JSON.parse(invoke([`--plan=${planPath}`,"--rollback",expected], databaseUrl));
    assert(rollback.restored === 1 && rollback.conflicts === 1, "Rollback did not restore the unchanged row and preserve the changed row");
    const after = await client.query("SELECT id,source_url,listing_platform_id,application_platform_id FROM jobs ORDER BY id");
    const unchangedRow = after.rows.find(row => row.id === firstId);
    const changedRow = after.rows.find(row => row.id === secondId);
    assert(unchangedRow?.listing_platform_id === null && unchangedRow?.application_platform_id === null,
      "Rollback did not restore the row still matching the pinned plan");
    assert(changedRow?.source_url.endsWith("24680136/") && changedRow.listing_platform_id === "linkedin",
      "Rollback overwrote a row whose source URL changed after apply");
    console.log(JSON.stringify({ disposable_schema: schema, dry_run: "passed", missing_and_wrong_digest_rejected: "passed",
      pinned_apply_and_resume: "passed", pinned_rollback_and_conflict_preservation: "passed", production_rows: 0 }, null, 2));
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    for (const path of [planPath, `${planPath}.tmp`]) { try { unlinkSync(path); } catch { /* absent */ } }
    try { rmdirSync(temp); } catch { /* already empty */ }
    await client.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
