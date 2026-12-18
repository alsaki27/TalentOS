/**
 * Bounded migration-191 source and legacy-route backfill.
 *
 * Default mode is a read-only dry run. Apply requires the exact plan file and
 * its SHA-256. Every row is rechecked against the source/apply URL digest;
 * mismatches are skipped. Writes are committed in bounded transactions and
 * attributed to one run UUID so rollback removes only rows created by that run.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";

type PlanEntry = { jobId: string; inputSha256: string; postingKey: string; legacyMode: string | null; legacyCheckedAt: string | null };
type Plan = {
  version: 1;
  runId: string;
  createdAt: string;
  batchSize: number;
  totals: { scanned: number; identifiedPostings: number; legacyChecksMatched: number };
  entries: PlanEntry[];
  sha256: string;
};
type Journal = {
  version: 1;
  runId: string;
  planSha256: string;
  lastJobId: string | null;
  applied: string[];
  skippedChanged: string[];
  alreadyApplied: string[];
};

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const has = (name: string) => args.includes(name);
const batchSize = Math.max(1, Math.min(Number(arg("--batch-size") ?? 100), 500));
const connectionString = process.env.JOB_APPLICATION_ROUTE_BACKFILL_DATABASE_URL;
if (!connectionString) throw new Error("Set JOB_APPLICATION_ROUTE_BACKFILL_DATABASE_URL to the intended PostgreSQL database");
const parsed = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) {
  throw new Error("Backfill database URL must use PostgreSQL and include a hostname");
}

function stableJson(value: unknown) { return JSON.stringify(value); }
function sha256(value: string) { return createHash("sha256").update(value).digest("hex"); }
function inputDigest(row: { id: string; source_url: string | null; apply_url: string | null; source: string | null;
  posting_key: string; legacy_mode: string | null; legacy_checked_at: string | null }) {
  return sha256(stableJson([row.id, row.source_url, row.apply_url, row.source, row.posting_key, row.legacy_mode, row.legacy_checked_at]));
}
function planDigest(plan: Omit<Plan, "sha256">) { return sha256(stableJson(plan)); }
function assertPlan(value: Plan): Plan {
  if (!value || value.version !== 1 || !/^[0-9a-f-]{36}$/i.test(value.runId) || !Array.isArray(value.entries)) {
    throw new Error("Invalid route backfill plan");
  }
  const { sha256: supplied, ...body } = value;
  if (!/^[a-f0-9]{64}$/.test(supplied) || planDigest(body) !== supplied) throw new Error("Plan SHA-256 does not match its contents");
  return value;
}

async function makePlan(client: Client, path: string) {
  const entries: PlanEntry[] = [];
  let cursor = "00000000-0000-0000-0000-000000000000";
  let scanned = 0;
  for (;;) {
    const page = await client.query<{ id: string; source_url: string | null; apply_url: string | null; source: string | null;
      posting_key: string | null; legacy_mode: string | null; legacy_checked_at: string | null }>(
      `SELECT j.id::text,j.source_url,j.apply_url,j.source,
         job_application_posting_key(COALESCE(NULLIF(btrim(j.source_url),''),NULLIF(btrim(j.apply_url),'')),false) AS posting_key,
         legacy.mode AS legacy_mode,legacy.checked_at::text AS legacy_checked_at
       FROM jobs j LEFT JOIN LATERAL (
         SELECT e.mode,e.checked_at FROM job_easy_apply_checks e
          WHERE e.job_id=j.id AND e.posting_key=job_easy_apply_posting_key(
            COALESCE(NULLIF(btrim(j.source_url),''),NULLIF(btrim(j.apply_url),'')))
          ORDER BY e.checked_at DESC LIMIT 1
       ) legacy ON true
       WHERE j.id > $1::uuid ORDER BY j.id LIMIT $2`, [cursor, batchSize],
    );
    if (!page.rows.length) break;
    for (const row of page.rows) {
      scanned++;
      cursor = row.id;
      if (!row.posting_key) continue;
      entries.push({ jobId: row.id, inputSha256: inputDigest({ ...row, posting_key: row.posting_key,
        legacy_mode: row.legacy_mode, legacy_checked_at: row.legacy_checked_at }), postingKey: row.posting_key,
        legacyMode: row.legacy_mode, legacyCheckedAt: row.legacy_checked_at });
    }
  }
  const body = { version: 1 as const, runId: randomUUID(), createdAt: new Date().toISOString(), batchSize,
    totals: { scanned, identifiedPostings: entries.length, legacyChecksMatched: entries.filter(entry => entry.legacyMode !== null).length }, entries };
  const plan: Plan = { ...body, sha256: planDigest(body) };
  await writeFile(path, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" });
  return plan;
}

async function applyPlan(client: Client, plan: Plan, journalPath: string) {
  let journal: Journal;
  try {
    journal = JSON.parse(await readFile(journalPath, "utf8")) as Journal;
    if (journal.runId !== plan.runId || journal.planSha256 !== plan.sha256) throw new Error("Journal belongs to a different plan");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    journal = { version: 1, runId: plan.runId, planSha256: plan.sha256, lastJobId: null, applied: [], skippedChanged: [], alreadyApplied: [] };
    await writeFile(journalPath, `${JSON.stringify(journal, null, 2)}\n`, { flag: "wx" });
  }
  const done = new Set([...journal.applied, ...journal.skippedChanged, ...journal.alreadyApplied]);
  for (let start = 0; start < plan.entries.length; start += plan.batchSize) {
    const batch = plan.entries.slice(start, start + plan.batchSize).filter(entry => !done.has(entry.jobId));
    if (!batch.length) continue;
    await client.query("BEGIN");
    try {
      const current = await client.query<{ id: string; source_url: string | null; apply_url: string | null; source: string | null;
        posting_key: string | null; legacy_mode: string | null; legacy_checked_at: string | null }>(
        `SELECT j.id::text,j.source_url,j.apply_url,j.source,
          job_application_posting_key(COALESCE(NULLIF(btrim(j.source_url),''),NULLIF(btrim(j.apply_url),'')),false) AS posting_key,
          legacy.mode AS legacy_mode,legacy.checked_at::text AS legacy_checked_at
         FROM jobs j LEFT JOIN LATERAL (
           SELECT e.mode,e.checked_at FROM job_easy_apply_checks e
            WHERE e.job_id=j.id AND e.posting_key=job_easy_apply_posting_key(
              COALESCE(NULLIF(btrim(j.source_url),''),NULLIF(btrim(j.apply_url),'')))
            ORDER BY e.checked_at DESC LIMIT 1
         ) legacy ON true WHERE j.id=ANY($1::uuid[]) ORDER BY j.id FOR UPDATE OF j`, [batch.map(row => row.jobId)],
      );
      const byId = new Map(current.rows.map(row => [row.id, row]));
      const outcomes: Journal = { ...journal, applied: [...journal.applied], skippedChanged: [...journal.skippedChanged], alreadyApplied: [...journal.alreadyApplied] };
      for (const entry of batch) {
        const row = byId.get(entry.jobId);
        if (!row || !row.posting_key || inputDigest({ ...row, posting_key: row.posting_key,
          legacy_mode: row.legacy_mode, legacy_checked_at: row.legacy_checked_at }) !== entry.inputSha256) {
          outcomes.skippedChanged.push(entry.jobId); continue;
        }
        const prior = await client.query("SELECT 1 FROM job_application_routes WHERE job_id=$1::uuid AND backfill_run_id=$2::uuid", [entry.jobId, plan.runId]);
        if (prior.rowCount) { outcomes.alreadyApplied.push(entry.jobId); continue; }
        const applied = await client.query<{ backfill_job_application_route_for_job: boolean }>(
          "SELECT backfill_job_application_route_for_job($1::uuid,$2::uuid)", [entry.jobId, plan.runId],
        );
        if (applied.rows[0]?.backfill_job_application_route_for_job) outcomes.applied.push(entry.jobId);
      }
      await client.query("COMMIT");
      journal = { ...outcomes, lastJobId: batch.at(-1)?.jobId ?? journal.lastJobId };
      await writeFile(journalPath, `${JSON.stringify(journal, null, 2)}\n`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  return journal;
}

async function rollbackRun(client: Client, runId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) throw new Error("--run-id must be a UUID");
  await client.query("BEGIN");
  try {
    const deletedCases = await client.query("DELETE FROM job_application_route_cases WHERE backfill_run_id=$1::uuid", [runId]);
    const deletedRoutes = await client.query(`DELETE FROM job_application_routes r WHERE r.backfill_run_id=$1::uuid
      AND (r.last_observation_id IS NULL OR EXISTS (SELECT 1 FROM job_application_route_observations o
        WHERE o.id=r.last_observation_id AND o.backfill_run_id=$1::uuid))
      AND NOT EXISTS (SELECT 1 FROM job_application_route_cases c WHERE c.route_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM job_application_route_observations o WHERE o.route_id=r.id AND o.backfill_run_id IS DISTINCT FROM $1::uuid)`, [runId]);
    const deletedObservations = await client.query(`DELETE FROM job_application_route_observations o
      WHERE o.backfill_run_id=$1::uuid
        AND NOT EXISTS (SELECT 1 FROM job_application_routes r WHERE r.id=o.route_id)
        AND NOT EXISTS (SELECT 1 FROM job_application_route_cases c WHERE c.latest_observation_id=o.id)`, [runId]);
    const deletedSources = await client.query(`DELETE FROM job_source_observations s WHERE s.backfill_run_id=$1::uuid
      AND NOT EXISTS (SELECT 1 FROM job_application_routes r WHERE r.job_id=s.job_id AND r.posting_key=s.posting_key)`, [runId]);
    const result = { cases: deletedCases.rowCount, routes: deletedRoutes.rowCount,
      observations: deletedObservations.rowCount, source_observations: deletedSources.rowCount };
    await client.query("COMMIT");
    return result;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

async function main() {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    if (has("--rollback")) {
      if (!has("--confirm-rollback")) throw new Error("Rollback requires --confirm-rollback and --run-id");
      const counts = await rollbackRun(client, arg("--run-id") ?? "");
      console.log(JSON.stringify({ mode: "rollback", runId: arg("--run-id"), removed: counts }, null, 2));
      return;
    }
    if (has("--apply")) {
      const planPath = arg("--plan");
      if (!planPath) throw new Error("Apply requires --plan and --expected-sha256");
      const plan = assertPlan(JSON.parse(await readFile(resolve(planPath), "utf8")) as Plan);
      if (arg("--expected-sha256") !== plan.sha256) throw new Error("--expected-sha256 must pin the exact plan digest");
      const journalPath = resolve(arg("--journal") ?? `${planPath}.journal.json`);
      const journal = await applyPlan(client, plan, journalPath);
      console.log(JSON.stringify({ mode: "apply", planSha256: plan.sha256, journalPath,
        applied: journal.applied.length, skippedChanged: journal.skippedChanged.length, alreadyApplied: journal.alreadyApplied.length }, null, 2));
      return;
    }
    const output = resolve(arg("--output") ?? `job-application-route-backfill-${new Date().toISOString().replaceAll(":", "-")}.json`);
    const plan = await makePlan(client, output);
    console.log(JSON.stringify({ mode: "dry-run", planPath: output, runId: plan.runId, sha256: plan.sha256, ...plan.totals }, null, 2));
  } finally { await client.end(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
