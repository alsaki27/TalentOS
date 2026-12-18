
/**
 * Audited, resumable platform backfill. Dry-run writes a durable plan; apply
 * consumes that exact plan, and rollback only restores rows attributed to run_id.
 *
 *   npx tsx --env-file=.env.local scripts/backfill-job-platforms.ts --dry-run --plan=outputs/job-platform-backfill/run.json
 *   npx tsx --env-file=.env.local scripts/backfill-job-platforms.ts --apply --plan=outputs/job-platform-backfill/run.json --expected-sha256=<digest>
 *   npx tsx --env-file=.env.local scripts/backfill-job-platforms.ts --rollback --plan=outputs/job-platform-backfill/run.json --expected-sha256=<digest>
 * Remote/production DATABASE_URL or NEON_DATABASE_URL must use sslmode=verify-full.
 *
 * Plans contain stable IDs, platform metadata, and hashes of URL/tag inputs; they
 * never contain raw URLs. Default mode is read-only and never writes to DB.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Client } from "pg";
import { classifyJobPlatforms, JOB_PLATFORM_CLASSIFIER_VERSION } from "../src/lib/jobPlatformClassifier";

type Inputs = { source_url: string | null; apply_url: string | null; source: string | null };
type Job = Inputs & { id: string } & PlatformFields;
type PlatformFields = {
  listing_platform_id: string | null; application_platform_id: string | null;
  listing_platform_source: string | null; listing_platform_status: string | null;
  listing_platform_evidence: any; application_platform_evidence: any; application_platform_status: string | null;
};
type Entry = { id: string; input_sha256: string; before: PlatformFields; after: PlatformFields };
type ClassifiedJob = Job & { canonical_platform_fields: PlatformFields };
type Plan = {
  version: 1; run_id: string; classifier_version: string; created_at: string;
  total_jobs: number; changed: number; skipped_manual_overrides: number;
  listing_platform_counts: Record<string, number>; entries: Entry[]; plan_sha256: string;
  applied_ids: string[]; conflict_ids: string[]; rolled_back_ids: string[]; rollback_conflict_ids: string[];
};

const BATCH_SIZE = 100;
const PLATFORM_COLUMNS: (keyof PlatformFields)[] = ["listing_platform_id", "application_platform_id", "listing_platform_source",
  "listing_platform_status", "listing_platform_evidence", "application_platform_evidence", "application_platform_status"];

function arg(name: string): string | undefined {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((item) => item.startsWith(prefix))?.slice(prefix.length);
}
function has(name: string) { return process.argv.slice(2).includes(name); }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value as object).sort().map((key) => `${JSON.stringify(key)}:${stable((value as any)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function sha(value: unknown) { return createHash("sha256").update(stable(value)).digest("hex"); }
function fields(job: Job): PlatformFields { return Object.fromEntries(PLATFORM_COLUMNS.map((key) => [key, job[key]])) as PlatformFields; }
function inputDigest(job: Inputs & { id: string }) { return sha({ id: job.id, source_url: job.source_url, apply_url: job.apply_url, source: job.source }); }
function same(a: unknown, b: unknown) { return stable(a) === stable(b); }
function stripRunMarker(value: PlatformFields): PlatformFields {
  return {
    ...value,
    listing_platform_evidence: value.listing_platform_evidence
      ? Object.fromEntries(Object.entries(value.listing_platform_evidence).filter(([key]) => key !== "backfill_run_id")) : value.listing_platform_evidence,
    application_platform_evidence: value.application_platform_evidence
      ? Object.fromEntries(Object.entries(value.application_platform_evidence).filter(([key]) => key !== "backfill_run_id")) : value.application_platform_evidence,
  };
}

async function readJobs(client: Client): Promise<ClassifiedJob[]> {
  const result: ClassifiedJob[] = [];
  let cursor: string | null = null;
  while (true) {
    const page: ClassifiedJob[] = (await client.query<ClassifiedJob>(cursor
      ? `SELECT id, source_url, apply_url, source, listing_platform_id, application_platform_id, listing_platform_source,
          listing_platform_status, listing_platform_evidence, application_platform_evidence, application_platform_status,
          classify_job_platform_fields(source_url, apply_url, source) AS canonical_platform_fields
         FROM jobs WHERE id > $1 ORDER BY id LIMIT $2`
      : `SELECT id, source_url, apply_url, source, listing_platform_id, application_platform_id, listing_platform_source,
          listing_platform_status, listing_platform_evidence, application_platform_evidence, application_platform_status,
          classify_job_platform_fields(source_url, apply_url, source) AS canonical_platform_fields
         FROM jobs ORDER BY id LIMIT $1`, cursor ? [cursor, BATCH_SIZE] : [BATCH_SIZE])).rows;
    if (!page.length) break;
    result.push(...page);
    cursor = page[page.length - 1].id;
  }
  return result;
}

function planDigest(plan: Omit<Plan, "plan_sha256" | "applied_ids" | "conflict_ids" | "rolled_back_ids" | "rollback_conflict_ids">) {
  return sha(plan);
}
function savePlan(path: string, plan: Plan) {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  writeFileSync(temp, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  renameSync(temp, target);
}
function loadPlan(path: string): Plan {
  const plan = JSON.parse(readFileSync(resolve(path), "utf8")) as Plan;
  const { plan_sha256, applied_ids, conflict_ids, rolled_back_ids, rollback_conflict_ids, ...manifest } = plan;
  if (plan.version !== 1 || plan.classifier_version !== JOB_PLATFORM_CLASSIFIER_VERSION || planDigest(manifest) !== plan_sha256) {
    throw new Error("Plan checksum/version validation failed");
  }
  return plan;
}

function classify(job: ClassifiedJob, runId: string): PlatformFields {
  const result = job.canonical_platform_fields;
  return {
    listing_platform_id: result.listing_platform_id,
    application_platform_id: result.application_platform_id,
    listing_platform_source: result.listing_platform_source,
    listing_platform_status: result.listing_platform_status,
    listing_platform_evidence: { ...result.listing_platform_evidence, backfill_run_id: runId },
    application_platform_evidence: result.application_platform_evidence
      ? { ...result.application_platform_evidence, backfill_run_id: runId } : null,
    application_platform_status: result.application_platform_status,
  };
}

function placeholders(batch: WriteEntry[], reverse: boolean): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const records = batch.map((entry) => {
    const expected = reverse ? entry.after : entry.before;
    const next = reverse ? entry.before : entry.after;
    const row = [entry.id, entry._source_url, entry._apply_url, entry._source, ...PLATFORM_COLUMNS.map((key) => expected[key]),
      ...PLATFORM_COLUMNS.map((key) => next[key])];
    const start = params.length + 1;
    params.push(...row);
    return `(${row.map((_, index) => {
      const param = start + index;
      if (index === 0) return `$${param}::uuid`;
      if (index >= 1 && index <= 3) return `$${param}::text`;
      return index === 8 || index === 9 || index === 15 || index === 16 ? `$${param}::jsonb` : `$${param}`;
    }).join(",")})`;
  });
  const columns = ["id", "source_url", "apply_url", "source_tag", ...PLATFORM_COLUMNS.map((key) => `expected_${key}`), ...PLATFORM_COLUMNS.map((key) => `next_${key}`)];
  const expectedPredicates = PLATFORM_COLUMNS.map((key) => `j.${key} IS NOT DISTINCT FROM v.expected_${key}`).join(" AND ");
  const setClause = PLATFORM_COLUMNS.map((key) => `${key} = v.next_${key}`).join(", ");
  return { sql: `UPDATE jobs AS j SET ${setClause} FROM (VALUES ${records.join(",")}) AS v(${columns.join(",")})
    WHERE j.id = v.id AND j.source_url IS NOT DISTINCT FROM v.source_url AND j.apply_url IS NOT DISTINCT FROM v.apply_url
      AND j.source IS NOT DISTINCT FROM v.source_tag AND ${expectedPredicates} RETURNING j.id`, params };
}

// Raw inputs are held only in memory and used as compare-and-swap values. The
// durable plan contains input_sha256 only, never their URL contents.
type WriteEntry = Entry & { _source_url: string | null; _apply_url: string | null; _source: string | null };
async function writeBatch(client: Client, batch: WriteEntry[], reverse: boolean): Promise<string[]> {
  const { sql, params } = placeholders(batch, reverse);
  return (await client.query<{ id: string }>(sql, params as any[])).rows.map((row) => row.id);
}

async function buildPlan(client: Client, path: string) {
  if (existsSync(resolve(path))) throw new Error(`Plan path already exists: ${resolve(path)}`);
  const runId = randomUUID();
  const jobs = await readJobs(client);
  const entries: Entry[] = [];
  const counts: Record<string, number> = {};
  let skippedManual = 0;
  const parityMismatches: string[] = [];
  for (const job of jobs) {
    const js = classifyJobPlatforms({ sourceUrl: job.source_url, applyUrl: job.apply_url, listingTag: job.source });
    const jsFields: PlatformFields = { listing_platform_id: js.listingPlatformId, application_platform_id: js.applicationPlatformId,
      listing_platform_source: js.listingPlatformSource, listing_platform_status: js.listingPlatformStatus,
      listing_platform_evidence: js.listingPlatformEvidence, application_platform_evidence: js.applicationPlatformEvidence,
      application_platform_status: js.applicationPlatformStatus };
    if (!same(jsFields, job.canonical_platform_fields)) parityMismatches.push(job.id);
  }
  if (parityMismatches.length) throw new Error(`TS/SQL classifier parity failed for ${parityMismatches.length} job(s); sample IDs: ${parityMismatches.slice(0, 20).join(", ")}`);
  for (const job of jobs) {
    if (job.listing_platform_source === "manual_override") { skippedManual++; continue; }
    const before = fields(job);
    if (same(stripRunMarker(before), job.canonical_platform_fields)) continue;
    const after = classify(job, runId);
    counts[after.listing_platform_id ?? "null"] = (counts[after.listing_platform_id ?? "null"] ?? 0) + 1;
    if (!same(before, after)) entries.push({ id: job.id, input_sha256: inputDigest(job), before, after });
  }
  const manifest = { version: 1 as const, run_id: runId, classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION,
    created_at: new Date().toISOString(), total_jobs: jobs.length, changed: entries.length,
    skipped_manual_overrides: skippedManual, listing_platform_counts: counts, entries };
  const plan: Plan = { ...manifest, plan_sha256: planDigest(manifest), applied_ids: [], conflict_ids: [], rolled_back_ids: [], rollback_conflict_ids: [] };
  savePlan(path, plan);
  console.log(JSON.stringify({ mode: "dry-run", total_jobs: plan.total_jobs, planned_changes: entries.length, classifier_parity_mismatches: 0,
    skipped_manual_overrides: skippedManual, listing_platform_counts: counts, run_id: runId, plan_sha256: plan.plan_sha256,
    plan: resolve(path), raw_urls_included: false, sample_changes: entries.slice(0, 20).map((entry) => ({ id: entry.id,
      previous_listing_platform_id: entry.before.listing_platform_id, listing_platform_id: entry.after.listing_platform_id,
      application_platform_id: entry.after.application_platform_id })) }, null, 2));
}

async function applyPlan(client: Client, path: string, plan: Plan) {
  const jobs = await readJobs(client);
  const current = new Map(jobs.map((job) => [job.id, job]));
  const applied = new Set(plan.applied_ids);
  const conflicts = new Set(plan.conflict_ids);
  const pending: WriteEntry[] = [];
  for (const entry of plan.entries) {
    if (applied.has(entry.id) || conflicts.has(entry.id)) continue;
    const job = current.get(entry.id);
    if (!job || inputDigest(job) !== entry.input_sha256) { conflicts.add(entry.id); continue; }
    if (same(fields(job), entry.after)) { applied.add(entry.id); continue; }
    if (!same(fields(job), entry.before)) { conflicts.add(entry.id); continue; }
    pending.push({ ...entry, _source_url: job.source_url, _apply_url: job.apply_url, _source: job.source });
  }
  for (let index = 0; index < pending.length; index += BATCH_SIZE) {
    const batch = pending.slice(index, index + BATCH_SIZE);
    const changed = new Set(await writeBatch(client, batch, false));
    for (const entry of batch) (changed.has(entry.id) ? applied : conflicts).add(entry.id);
    plan.applied_ids = [...applied].sort();
    plan.conflict_ids = [...conflicts].sort();
    savePlan(path, plan);
  }
  plan.applied_ids = [...applied].sort();
  plan.conflict_ids = [...conflicts].sort();
  savePlan(path, plan);
  console.log(JSON.stringify({ mode: "apply", run_id: plan.run_id, plan_sha256: plan.plan_sha256,
    applied: applied.size, conflicts: conflicts.size, conflict_ids: [...conflicts].slice(0, 50), plan: resolve(path) }, null, 2));
}

async function rollbackPlan(client: Client, path: string, plan: Plan) {
  const jobs = await readJobs(client);
  const current = new Map(jobs.map((job) => [job.id, job]));
  const rolledBack = new Set(plan.rolled_back_ids);
  const conflicts = new Set(plan.rollback_conflict_ids);
  const applied = new Set(plan.applied_ids);
  const pending: WriteEntry[] = [];
  // Progress arrays are resumability hints, not authorization. Derive rollback
  // candidates from the immutable plan and the live run marker, then retain the
  // exact before/after/input compare-and-swap below.
  for (const entry of plan.entries) {
    const id = entry.id;
    if (rolledBack.has(id) || conflicts.has(id)) continue;
    const job = current.get(id);
    if (!job) {
      if (applied.has(id)) conflicts.add(id);
      continue;
    }
    if (job.listing_platform_evidence?.backfill_run_id !== plan.run_id) {
      if (applied.has(id)) conflicts.add(id);
      continue;
    }
    if (inputDigest(job) !== entry.input_sha256 || !same(fields(job), entry.after)) { conflicts.add(id); continue; }
    pending.push({ ...entry, _source_url: job.source_url, _apply_url: job.apply_url, _source: job.source });
  }
  for (let index = 0; index < pending.length; index += BATCH_SIZE) {
    const batch = pending.slice(index, index + BATCH_SIZE);
    const changed = new Set(await writeBatch(client, batch, true));
    for (const entry of batch) (changed.has(entry.id) ? rolledBack : conflicts).add(entry.id);
    plan.rolled_back_ids = [...rolledBack].sort();
    plan.rollback_conflict_ids = [...conflicts].sort();
    savePlan(path, plan);
  }
  plan.rolled_back_ids = [...rolledBack].sort();
  plan.rollback_conflict_ids = [...conflicts].sort();
  savePlan(path, plan);
  console.log(JSON.stringify({ mode: "rollback", run_id: plan.run_id, restored: rolledBack.size,
    conflicts: conflicts.size, conflict_ids: [...conflicts].slice(0, 50), plan: resolve(path) }, null, 2));
}

async function main() {
  const path = arg("--plan");
  if (!path) throw new Error("Specify --plan=<file>. Default invocation is dry-run plan creation.");
  const apply = has("--apply");
  const rollback = has("--rollback");
  if (apply && rollback) throw new Error("Choose either --apply or --rollback");
  const approvedPlan = apply || rollback ? loadPlan(path) : null;
  if (approvedPlan) requirePinnedDigest(approvedPlan);

  const rawDatabaseUrl = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL;
  if (!rawDatabaseUrl) throw new Error("Set DATABASE_URL or NEON_DATABASE_URL to the intended PostgreSQL database");
  const parsedDatabaseUrl = new URL(rawDatabaseUrl);
  if (!["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol)) throw new Error("Database URL must use PostgreSQL");
  const isLocalDatabase = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(parsedDatabaseUrl.hostname);
  // Direct pg connections do not use the web helper's permissive TLS override.
  // Approved remote/production URLs must request CA and hostname validation.
  const sslModes = parsedDatabaseUrl.searchParams.getAll("sslmode");
  if (!isLocalDatabase && (sslModes.length !== 1 || sslModes[0] !== "verify-full")) {
    throw new Error("Remote backfill connections require sslmode=verify-full");
  }
  const client = new Client({ connectionString: rawDatabaseUrl });
  await client.connect();
  try {
    if (!approvedPlan) return await buildPlan(client, path);
    return await (rollback ? rollbackPlan(client, path, approvedPlan) : applyPlan(client, path, approvedPlan));
  } finally {
    await client.end();
  }
}

function requirePinnedDigest(plan: Plan) {
  const pinned = arg("--expected-sha256");
  if (!pinned || !/^[a-f0-9]{64}$/.test(pinned)) {
    throw new Error("Writes require --expected-sha256=<approved plan digest>");
  }
  if (pinned !== plan.plan_sha256) throw new Error("Pinned expected SHA-256 does not match the plan");
}

main().catch((error) => { console.error("FATAL:", error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
