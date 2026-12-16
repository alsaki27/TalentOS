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
const outsideClientFor = (url: string) => new Client({ connectionString: url });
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
    const secondStaff = randomUUID();
    const job = randomUUID();
    await client.query("INSERT INTO profiles(user_id) VALUES($1),($2)", [staff,secondStaff]);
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
    const conflict = await call({key:"route-conflict-0004",digest:"d".repeat(64),routeKind:"external",destination:"https://careers.synthetic.org/roles/123456",
      observedAt:new Date(Date.now()+3000).toISOString(),version:1,trusted:false});
    assert(conflict.rows[0].outcome === "needs_review" && Number(conflict.rows[0].route_version) === 2 && conflict.rows[0].destination_status === "review",
      `Conflicting route did not fail to review and invalidate version: ${JSON.stringify(conflict.rows[0])}`);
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

    const caseState = await client.query(`SELECT c.id::text AS case_id,c.owner_user_id::text AS owner_user_id,
        c.latest_observation_id::text AS latest_observation_id,r.id::text AS route_id,r.route_version,
        r.destination_url,r.destination_status,c.status,c.backfill_run_id
      FROM job_application_route_cases c JOIN job_application_routes r ON r.id=c.route_id WHERE c.job_id=$1`, [job]);
    const routeCase = caseState.rows[0];
    const ownerDigest = (action: string) => (action === "claim" ? "1" : "2").repeat(64);
    const ownership = (connection: Client, actor: string, action: string, expectedOwner: string | null, key: string, digest: string) =>
      connection.query(`SELECT * FROM ${schema}.mutate_job_application_route_case_ownership(
        $1::uuid,$2::uuid,$3::text,$4::bigint,$5::uuid,$6::text,$7::text,$8::text)`,
        [routeCase.case_id,actor,action,2,expectedOwner,action === "claim" ? "Claiming route correction" : "Releasing route correction",key,digest]);
    await client.query("UPDATE job_application_route_cases SET backfill_run_id=$2::uuid WHERE id=$1::uuid",[routeCase.case_id,randomUUID()]);
    const secondClient = outsideClientFor(connectionString);
    await secondClient.connect();
    await secondClient.query(`SET search_path TO "${schema}", public`);
    try {
      const claims = await Promise.all([
        ownership(client,staff,"claim",null,"owner-claim-staff-0001",ownerDigest("claim")),
        ownership(secondClient,secondStaff,"claim",null,"owner-claim-staff-0002",ownerDigest("claim")),
      ]);
      assert(claims.filter(result => result.rows[0].outcome === "accepted").length === 1 &&
        claims.filter(result => result.rows[0].outcome === "stale").length === 1,
        "Concurrent route-case claims did not serialize to one owner");
    } finally { await secondClient.end(); }
    const afterClaim = await client.query(`SELECT owner_user_id::text,status,backfill_run_id::text FROM job_application_route_cases WHERE id=$1::uuid`,[routeCase.case_id]);
    const winningOwner = afterClaim.rows[0].owner_user_id;
    assert(winningOwner && afterClaim.rows[0].status === "assigned" && afterClaim.rows[0].backfill_run_id === null,
      "Claim did not self-assign, clear rollback attribution, and preserve an audit-safe state");
    const ownClaimRetry = await ownership(client,winningOwner,"claim",null,
      winningOwner === staff ? "owner-claim-staff-0001" : "owner-claim-staff-0002",
      ownerDigest("claim"));
    assert(ownClaimRetry.rows[0].outcome === "idempotent", "Claim retry was not idempotent");
    const staleRefresh = await call({key:"route-after-claim-0006",digest:"1".repeat(64),routeKind:"external",destination:destination1,
      observedAt:new Date(Date.now()+6000).toISOString(),version:2,trusted:false});
    assert(staleRefresh.rows[0].outcome === "stale", "Freshness observation on a review route was not treated as stale");
    const reopened = await client.query(`SELECT owner_user_id::text,status FROM job_application_route_cases WHERE id=$1::uuid`,[routeCase.case_id]);
    assert(reopened.rows[0].owner_user_id === winningOwner && reopened.rows[0].status === "assigned",
      "Incidental route re-open did not preserve its owner and assigned status");
    const wrongRelease = await ownership(client,winningOwner === staff ? secondStaff : staff,"release",winningOwner,
      "owner-release-wrong-0001","3".repeat(64));
    assert(wrongRelease.rows[0].outcome === "rejected", "A different admin released another person's claim");
    const released = await ownership(client,winningOwner,"release",winningOwner,
      "owner-release-self-0001","4".repeat(64));
    assert(released.rows[0].outcome === "accepted", "Self-release failed");
    const ownershipAudit = await client.query(`SELECT action,previous_owner_user_id::text,new_owner_user_id::text,reason
      FROM job_application_route_case_ownership_events WHERE case_id=$1 ORDER BY created_at`,[routeCase.case_id]);
    assert(ownershipAudit.rows.length === 2 && ownershipAudit.rows[0].action === "claim" &&
      ownershipAudit.rows[0].new_owner_user_id === winningOwner && ownershipAudit.rows[1].action === "release" &&
      ownershipAudit.rows[1].previous_owner_user_id === winningOwner,
      "Ownership changes were not durably attributed to actor, old/new owner, and reason");

    const claimForCorrection = await ownership(client,staff,"claim",null,"owner-claim-correction-0001","5".repeat(64));
    assert(claimForCorrection.rows[0].outcome === "accepted", "Correction case could not be self-claimed");
    const currentBeforeCorrection = await client.query(`SELECT c.latest_observation_id::text,r.route_version,r.destination_url
      FROM job_application_route_cases c JOIN job_application_routes r ON r.id=c.route_id WHERE c.id=$1::uuid`,[routeCase.case_id]);
    const correctionUrl = "https://jobs.lever.co/example-org/01234567-89ab-cdef-0123-456789abcdef";
    const correctionKey = "staff-correction-route-0001", correctionDigest = "6".repeat(64);
    const correction = await client.query(`SELECT * FROM ${schema}.propose_job_application_route_correction(
      $1::uuid,$2::uuid,$3::bigint,$4::uuid,'external'::text,$5::text,$6::text,$7::text,$8::text)`,
      [routeCase.case_id,staff,2,currentBeforeCorrection.rows[0].latest_observation_id,correctionUrl,
        "Correcting the destination after review","staff-correction-route-0001",correctionDigest]);
    assert(correction.rows[0].outcome === "needs_review" && Number(correction.rows[0].route_version) === 3 &&
      correction.rows[0].destination_status === "review", "Correction proposal did not enter review and bump route version");
    assert(currentBeforeCorrection.rows[0].destination_url === destination1, "Fixture route did not start with its prior verified URL");
    const proposalId = correction.rows[0].observation_id;
    const duplicateCorrection = await client.query(`SELECT * FROM ${schema}.propose_job_application_route_correction(
      $1::uuid,$2::uuid,$3::bigint,$4::uuid,'external'::text,$5::text,$6::text,$7::text,$8::text)`,
      [routeCase.case_id,staff,2,currentBeforeCorrection.rows[0].latest_observation_id,correctionUrl,
        "Correcting the destination after review","staff-correction-route-0001",correctionDigest]);
    assert(duplicateCorrection.rows[0].outcome === "idempotent" && duplicateCorrection.rows[0].observation_id === proposalId,
      "Correction retry was not idempotent after the route version advanced");
    const staleCorrection = await client.query(`SELECT * FROM ${schema}.propose_job_application_route_correction(
      $1::uuid,$2::uuid,2::bigint,$3::uuid,'external'::text,'https://other.synthetic.org/jobs/123456'::text,
      'Stale correction should not win','staff-correction-stale-0001',$4::text)`,
      [routeCase.case_id,staff,currentBeforeCorrection.rows[0].latest_observation_id,"a".repeat(64)]);
    assert(staleCorrection.rows[0].outcome === "stale", "Stale correction proposal was accepted after the case advanced");
    const invalidCorrection = await client.query(`SELECT * FROM ${schema}.propose_job_application_route_correction(
      $1::uuid,$2::uuid,$3::bigint,$4::uuid,'external'::text,'https://jobs.example/roles/123456'::text,
      'Unsafe URL should be rejected','staff-correction-invalid-0001',$5::text)`,
      [routeCase.case_id,staff,3,proposalId,"7".repeat(64)]);
    assert(invalidCorrection.rows[0].outcome === "rejected", "Unsafe correction URL reached route review");
    const routeAfterProposal = await client.query("SELECT destination_url,destination_status FROM job_application_routes WHERE id=$1::uuid",[routeCase.route_id]);
    assert(routeAfterProposal.rows[0].destination_url === destination1 && routeAfterProposal.rows[0].destination_status === "review",
      "Correction changed the active destination before separate approval");
    const automatedDuringProposal = await call({key:"route-during-correction-0007",digest:"8".repeat(64),routeKind:"external",
      destination:"https://other.synthetic.org/jobs/123456",observedAt:new Date(Date.now()+7000).toISOString(),version:3,trusted:false});
    const latestDuringProposal = await client.query(`SELECT latest_observation_id::text FROM job_application_route_cases WHERE id=$1::uuid`,[routeCase.case_id]);
    assert(automatedDuringProposal.rows[0].outcome === "stale" && latestDuringProposal.rows[0].latest_observation_id === proposalId,
      "Automated observation superseded a pending staff correction");
    const approval = await client.query(`SELECT * FROM ${schema}.review_job_application_route_observation(
      $1::uuid,$2::uuid,$3::uuid,3::bigint,'approve'::text,'Approved corrected destination',
      'staff-correction-approval-0001'::text,$4::text)`,[job,proposalId,staff,"9".repeat(64)]);
    assert(approval.rows[0].outcome === "accepted" && Number(approval.rows[0].route_version) === 4 &&
      approval.rows[0].destination_status === "verified", "Exact correction approval did not produce the verified route");
    const approvalRetry = await client.query(`SELECT * FROM ${schema}.review_job_application_route_observation(
      $1::uuid,$2::uuid,$3::uuid,3::bigint,'approve'::text,'Approved corrected destination',
      'staff-correction-approval-0001'::text,$4::text)`,[job,proposalId,staff,"9".repeat(64)]);
    assert(approvalRetry.rows[0].outcome === "idempotent", "Approval retry after resolution was not idempotent");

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
      case_ownership_concurrency_audit: "passed", correction_stale_hold_and_exact_approval: "passed",
      backfill_dry_run_apply_rollback: "passed", production_rows: 0 }, null, 2));
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await client.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
