/** Local-only PostgreSQL lifecycle check for migration 191. */
import { randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "pg";

const connectionString = process.env.JOB_APPLICATION_ROUTE_CHECK_DATABASE_URL;
let databaseUrl: URL | null = null;
try { if (connectionString) databaseUrl = new URL(connectionString); } catch { /* rejected below */ }
if (!databaseUrl || !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    !["127.0.0.1", "localhost"].includes(databaseUrl.hostname)) {
  throw new Error("Set JOB_APPLICATION_ROUTE_CHECK_DATABASE_URL to a disposable localhost PostgreSQL database");
}
const schema = `job_routes_check_${randomUUID().replaceAll("-", "")}`;
const client = new Client({ connectionString });
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const runCli = (cliArgs: string[], backfillUrl: string) => JSON.parse(execFileSync(process.execPath,
  [resolve("node_modules/tsx/dist/cli.mjs"), resolve("scripts/backfill-job-application-routes.ts"), ...cliArgs],
  { encoding: "utf8", env: { ...process.env, JOB_APPLICATION_ROUTE_BACKFILL_DATABASE_URL: backfillUrl } }));

async function main() {
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);
    await client.query(`CREATE TABLE profiles(user_id uuid PRIMARY KEY,is_active boolean DEFAULT true);
      CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_url text,apply_url text,source text,is_active boolean DEFAULT true)`);
    await client.query(readFileSync(resolve("sql/neon_fixes/159_job_easy_apply_checks.sql"), "utf8"));
    await client.query(readFileSync(resolve("sql/neon_fixes/189_job_platform_registry.sql"), "utf8"));
    await client.query(readFileSync(resolve("sql/neon_fixes/191_job_application_routes.sql"), "utf8"));
    const signatures = await client.query(`SELECT n.nspname,p.oid::regprocedure::text AS signature
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE p.proname='record_job_application_route_observation'`);
    assert(signatures.rows.some(row => row.nspname === schema), "route writer function missing from disposable schema");

    const keys = await client.query<{ key: string | null }>(`SELECT job_application_posting_key(url,verified) AS key
      FROM (VALUES
        ('https://job-boards.greenhouse.io/acme/jobs/123',false),
        ('https://job-boards.greenhouse.io/acme/jobs/124',false),
        ('https://acme.wd5.myworkdayjobs.com/en-US/acme/job/Seattle/Engineer_JR000123',false),
        ('https://acme.wd5.myworkdayjobs.com/en-US/acme/job/Seattle/Designer_JR000124',false),
        ('https://hiringcafe.com/job/sample-role-3tozov5upof4o8d4',false),
        ('https://unknown.example/search/jobs/123456',true),
        ('https://unknown.example/jobs/role-123456',false),
        ('https://unknown.example/jobs/role-123456',true)
      ) AS cases(url,verified)`);
    assert(keys.rows[0].key === "greenhouse:acme:123" && keys.rows[1].key === "greenhouse:acme:124", "Greenhouse postings with the same tenant were merged");
    assert(keys.rows[2].key?.endsWith(":jr000123") && keys.rows[3].key?.endsWith(":jr000124") && keys.rows[2].key !== keys.rows[3].key, "Workday requisition IDs were not parsed distinctly");
    assert(keys.rows[4].key === "hiringcafe:3tozov5upof4o8d4", "HiringCafe.com ID parsing failed");
    assert(keys.rows[5].key === null && keys.rows[6].key === null && keys.rows[7].key?.startsWith("url:"), "Unknown/search URL fallback was not evidence-gated");

    const staff = randomUUID();
    const job = randomUUID();
    await client.query("INSERT INTO profiles(user_id) VALUES($1)", [staff]);
    await client.query("INSERT INTO jobs(id,source_url,apply_url,source) VALUES($1,$2,$3,'extension')",
      [job,"https://www.linkedin.com/jobs/view/12345678/","https://www.linkedin.com/jobs/view/12345678/"]);
    const observation = await client.query<{ id: string; observed_posting_key: string }>(
      "SELECT source_observation_id::text AS id,observed_posting_key FROM record_job_source_observation($1,$2,'extension',true)",
      [job,"https://www.linkedin.com/jobs/view/12345678/"]);
    const sourceObservationId = observation.rows[0].id;
    assert(observation.rows[0].observed_posting_key === "linkedin:12345678", "Source observation key mismatch");

    const destination1 = "https://jobs.greenhouse.io/acme/jobs/8675309";
    const call = async (input: { key: string; digest: string; routeKind: string; destination: string | null; observedAt: string; version: number | null; trusted: boolean }) =>
      client.query(`SELECT * FROM ${schema}.record_job_application_route_observation(
        $1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::timestamptz,$8::text,$9::text,$10::text,$11::uuid,$12::bigint,$13::boolean)`,
      [job,sourceObservationId,input.routeKind,input.destination,"verified_final_main_frame_url","background_verifier",input.observedAt,
        null,input.key,input.digest,staff,input.version,input.trusted]);
    const first = await call({key:"route-first-0001",digest:"a".repeat(64),routeKind:"external",destination:destination1,
      observedAt:new Date().toISOString(),version:null,trusted:true});
    assert(first.rows[0].outcome === "accepted" && first.rows[0].destination_status === "verified" && Number(first.rows[0].route_version) === 1,
      "Trusted exact route did not create verified version 1");
    const same = await call({key:"route-same-0002",digest:"b".repeat(64),routeKind:"external",destination:destination1,
      observedAt:new Date(Date.now()+1000).toISOString(),version:1,trusted:false});
    assert(same.rows[0].outcome === "accepted" && Number(same.rows[0].route_version) === 1 && same.rows[0].destination_status === "verified",
      "Weaker same-destination recapture changed route verification/version");
    const absence = await call({key:"route-unknown-0003",digest:"c".repeat(64),routeKind:"unknown",destination:null,
      observedAt:new Date(Date.now()+2000).toISOString(),version:1,trusted:false});
    assert(absence.rows[0].outcome === "accepted" && Number(absence.rows[0].route_version) === 1 && absence.rows[0].destination_status === "verified",
      "Unknown/card observation revoked an existing verified route");
    const conflict = await call({key:"route-conflict-0004",digest:"d".repeat(64),routeKind:"external",destination:"https://careers.example/roles/123456",
      observedAt:new Date(Date.now()+3000).toISOString(),version:1,trusted:false});
    assert(conflict.rows[0].outcome === "needs_review" && Number(conflict.rows[0].route_version) === 2 && conflict.rows[0].destination_status === "review",
      "Conflicting route did not fail to review and invalidate version");
    const state = await client.query(`SELECT r.route_version,r.destination_status,r.destination_url,count(c.id)::int AS cases
      FROM job_application_routes r LEFT JOIN job_application_route_cases c ON c.route_id=r.id
      WHERE r.job_id=$1 GROUP BY r.id`, [job]);
    assert(state.rows[0].destination_url === destination1 && state.rows[0].cases === 1, "Conflict overwrote prior evidence or failed to open one case");

    const onboardingHost = "apply.unlisted-platform.org";
    const onboardingJobs = [randomUUID(),randomUUID()];
    const onboardingSourceIds: string[] = [];
    for (let index = 0; index < onboardingJobs.length; index++) {
      const onboardingJob = onboardingJobs[index];
      const postingUrl = `https://www.linkedin.com/jobs/view/${90000000 + index}/`;
      await client.query("INSERT INTO jobs(id,source_url,apply_url,source) VALUES($1,$2,$2,'extension')", [onboardingJob,postingUrl]);
      const source = await client.query("SELECT source_observation_id::text FROM record_job_source_observation($1,$2,'extension',true)",
        [onboardingJob,postingUrl]);
      onboardingSourceIds.push(source.rows[0].source_observation_id);
      await client.query(`SELECT * FROM record_job_application_route_observation(
        $1::uuid,$2::uuid,'external'::text,$3::text,'apply_link_hint'::text,'job_capture_extension'::text,now(),
        'unknown_destination'::text,$4::text,$5::text,$6::uuid,NULL::bigint,false::boolean)`,
        [onboardingJob,onboardingSourceIds[index],`https://${onboardingHost}/jobs/${index + 1}23456`,
          `onboarding-route-${index}-0001`,String(index + 1).repeat(64),staff]);
    }
    await client.query(`SELECT * FROM record_job_application_route_observation(
      $1::uuid,$2::uuid,'external'::text,$3::text,'apply_link_hint'::text,'job_capture_extension'::text,now(),
      'unknown_destination'::text,'onboarding-route-refresh-0001'::text,$4::text,$5::uuid,NULL::bigint,false::boolean)`,
      [onboardingJobs[1],onboardingSourceIds[1],`https://${onboardingHost}/jobs/2234567`,"f".repeat(64),staff]);
    const onboarding = await client.query(`SELECT b.onboarding_key,count(DISTINCT l.route_id)::int AS routes,
        count(DISTINCT l.case_id)::int AS cases FROM job_application_platform_onboarding b
        JOIN job_application_platform_onboarding_routes l ON l.onboarding_id=b.id
        WHERE b.observed_host=$1 GROUP BY b.id`, [onboardingHost]);
    assert(onboarding.rows.length === 1 && onboarding.rows[0].onboarding_key === `host:${onboardingHost}` &&
      onboarding.rows[0].routes === 2 && onboarding.rows[0].cases === 2,
      "Platform onboarding did not dedupe by host or count distinct affected route cases");

    const outside = new Client({ connectionString });
    await outside.connect();
    try {
      await outside.query(`SET search_path TO "${schema}", public`);
      const idem = "route-race-0005", digest = "e".repeat(64), at = new Date(Date.now()+4000).toISOString();
      const concurrent = async (connection: Client) => connection.query(`SELECT * FROM ${schema}.record_job_application_route_observation(
        $1::uuid,$2::uuid,'external'::text,$3::text,'candidate_hint'::text,'job_capture_extension'::text,$4::timestamptz,
        'hint'::text,$5::text,$6::text,$7::uuid,2::bigint,false::boolean)`,
        [job,sourceObservationId,destination1,at,idem,digest,staff]);
      const results = await Promise.all([concurrent(client),concurrent(outside)]);
      assert(results.every(result => ["stale","needs_review","idempotent"].includes(result.rows[0].outcome)),
        "Concurrent same-key observation bypassed route lock/version check");
    } finally { await outside.end(); }

    const legacyJob = randomUUID();
    const changedJob = randomUUID();
    await client.query("INSERT INTO jobs(id,source_url,apply_url,source) VALUES($1,$2,$2,'extension'),($3,$4,$4,'extension')",
      [legacyJob,"https://www.linkedin.com/jobs/view/98765432/",changedJob,"https://www.linkedin.com/jobs/view/98765433/"]);
    await client.query("INSERT INTO job_easy_apply_checks(job_id,posting_key,mode,checked_by_user_id) VALUES($1,'linkedin:98765432','native',$2),($3,'linkedin:98765433','native',$2)",
      [legacyJob,staff,changedJob]);
    const temp = mkdtempSync(join(tmpdir(), "job-route-backfill-check-"));
    const planPath = join(temp, "plan.json"), journalPath = join(temp, "journal.json");
    const scopedUrl = new URL(connectionString);
    scopedUrl.searchParams.set("options", `-csearch_path=${schema},public`);
    try {
      const dry = runCli(["--output",planPath,"--batch-size","2"], scopedUrl.toString());
      assert(dry.mode === "dry-run" && dry.sha256 && dry.planPath === planPath, "Backfill CLI did not emit a pinned dry-run plan");
      await client.query("UPDATE jobs SET source_url='https://jobs.greenhouse.io/acme/jobs/1234567' WHERE id=$1", [changedJob]);
      const apply = runCli(["--apply","--plan",planPath,"--expected-sha256",dry.sha256,"--journal",journalPath], scopedUrl.toString());
      assert(apply.applied === 1 && apply.skippedChanged >= 1, "Backfill CLI did not apply bounded eligible rows and skip changed inputs");
      const route = await client.query("SELECT route_kind,destination_status FROM job_application_routes WHERE job_id=$1", [legacyJob]);
      assert(route.rows[0]?.route_kind === "board_native" && route.rows[0]?.destination_status === "verified", "Exact matching legacy native check was not safely imported");
      const changedRoute = await client.query("SELECT 1 FROM job_application_routes WHERE job_id=$1", [changedJob]);
      assert(!changedRoute.rowCount, "Legacy check was promoted after its source URL changed");
      runCli(["--apply","--plan",planPath,"--expected-sha256",dry.sha256,"--journal",journalPath], scopedUrl.toString());
      const rolledBack = runCli(["--rollback","--confirm-rollback","--run-id",dry.runId], scopedUrl.toString());
      assert(rolledBack.mode === "rollback" && rolledBack.removed.routes === 1, "Backfill rollback did not remove only the route created by this run");
    } finally {
      for (const path of [planPath,journalPath]) { try { unlinkSync(path); } catch { /* absent */ } }
      try { unlinkSync(`${planPath}.journal.json`); } catch { /* absent */ }
    }

    console.log(JSON.stringify({ migration: "191", schema, cases: "passed", trusted_route: "passed", weak_refresh: "passed",
      unknown_card: "passed", conflict_review: "passed", concurrent_same_key: "passed", platform_onboarding_dedup: "passed",
      backfill_dry_run_apply_rollback: "passed", production_rows: 0 }, null, 2));
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await client.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
