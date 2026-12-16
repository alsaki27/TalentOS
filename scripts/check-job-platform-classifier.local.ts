/** Local-only migration, trigger, and TypeScript/SQL classifier parity check. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { classifyJobPlatforms } from "../src/lib/jobPlatformClassifier";

const connectionString = process.env.JOB_PLATFORM_CHECK_DATABASE_URL;
if (!connectionString || !/^(postgres|postgresql):\/\/[^/]*127\.0\.0\.1/.test(connectionString)) {
  throw new Error("Set JOB_PLATFORM_CHECK_DATABASE_URL to a disposable localhost PostgreSQL database");
}
const schema = `job_platform_check_${randomUUID().replace(/-/g, "")}`;
const client = new Client({ connectionString });
const cases = [
  { label: "recognized apply-only", sourceUrl: null, applyUrl: "https://www.linkedin.com/jobs/view/1", listingTag: "extension" },
  { label: "source alias", sourceUrl: null, applyUrl: null, listingTag: "actalentservices" },
  { label: "hiring cafe alias", sourceUrl: null, applyUrl: null, listingTag: "hiringcafe" },
  { label: "userinfo host", sourceUrl: "https://linkedin.com@evil.test/job", applyUrl: null, listingTag: null },
  { label: "encoded host", sourceUrl: "https://%6cinkedin.com/jobs", applyUrl: null, listingTag: null },
  { label: "uppercase scheme", sourceUrl: "HTTPS://acme.myworkdayjobs.com/en-US/jobs", applyUrl: null, listingTag: null },
  { label: "invalid authority port", sourceUrl: "https://linkedin.com:abc/jobs", applyUrl: null, listingTag: null },
  { label: "trailing dot", sourceUrl: "https://linkedin.com./jobs", applyUrl: null, listingTag: null },
  { label: "unlabeled site", sourceUrl: "https://newportal.example/jobs", applyUrl: null, listingTag: null },
  { label: "QA fallback", sourceUrl: null, applyUrl: null, listingTag: "internal QA" },
  { label: "no URL", sourceUrl: null, applyUrl: null, listingTag: "extension" },
  { label: "application hint", sourceUrl: "https://jobs.example/posting", applyUrl: "https://jobs.lever.co/acme/123", listingTag: null },
  { label: "posting host only", sourceUrl: "https://careers.example.greenhouse.io/job", applyUrl: null, listingTag: null },
];

async function main() {
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);
    await client.query(`CREATE TABLE jobs (id text PRIMARY KEY, source_url text, apply_url text, source text)`);
    await client.query(readFileSync(resolve("sql/neon_fixes/189_job_platform_registry.sql"), "utf8"));
    for (const item of cases) {
      const { rows } = await client.query(`SELECT classify_job_platform_fields($1,$2,$3) AS fields`,
        [item.sourceUrl, item.applyUrl, item.listingTag]);
      const actual = rows[0].fields;
      const expected = classifyJobPlatforms({ sourceUrl: item.sourceUrl, applyUrl: item.applyUrl, listingTag: item.listingTag });
      const normalized = {
        listing_platform_id: expected.listingPlatformId,
        listing_platform_source: expected.listingPlatformSource,
        listing_platform_status: expected.listingPlatformStatus,
        listing_platform_evidence: expected.listingPlatformEvidence,
        application_platform_id: expected.applicationPlatformId,
        application_platform_status: expected.applicationPlatformStatus,
        application_platform_evidence: expected.applicationPlatformEvidence,
      };
      if (JSON.stringify(sort(actual)) !== JSON.stringify(sort(normalized))) {
        throw new Error(`${item.label} parity mismatch: SQL=${JSON.stringify(actual)} TS=${JSON.stringify(normalized)}`);
      }
    }
    const inserted = await client.query(`INSERT INTO jobs (id,source_url,apply_url,source) VALUES ('trigger-job',NULL,'https://linkedin.com/jobs/1','extension') RETURNING *`);
    if (inserted.rows[0].listing_platform_id !== "linkedin" || inserted.rows[0].application_platform_status !== "hint") {
      throw new Error("INSERT trigger did not persist the canonical apply-only classification");
    }
    await client.query(`UPDATE jobs SET listing_platform_id='indeed', listing_platform_source='manual_override' WHERE id='trigger-job'`);
    await client.query(`UPDATE jobs SET source_url='https://acme.myworkdayjobs.com/jobs' WHERE id='trigger-job'`);
    const overridden = await client.query(`SELECT listing_platform_id,listing_platform_source,platform_override_audit FROM jobs WHERE id='trigger-job'`);
    if (overridden.rows[0].listing_platform_id !== "indeed" || overridden.rows[0].listing_platform_source !== "manual_override" || overridden.rows[0].platform_override_audit.length !== 1) {
      throw new Error("Manual override did not persist or produce one audit entry");
    }
    console.log(JSON.stringify({ migration: "189", schema: schema, parity_cases: cases.length,
      raw_urls_logged: false, trigger_insert: "passed", manual_override_and_url_change: "passed" }, null, 2));
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await client.end();
  }
}

function sort(value: any): any {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])]));
  return value;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
