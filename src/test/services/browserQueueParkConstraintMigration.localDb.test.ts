import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const local = (() => { try { const target=new URL(url ?? ""); return target.hostname === "127.0.0.1" && target.pathname === "/postgres"; } catch { return false; } })();
const migrationPath = "sql/neon_fixes/186_remove_legacy_queue_result_check.sql";
const newResultExpression = `((status IN ('queued','leased','parked') AND completed_at IS NULL AND result IS NULL AND result_hash IS NULL)
 OR (status NOT IN ('queued','leased','parked') AND completed_at IS NOT NULL AND result IS NOT NULL AND result_hash IS NOT NULL))`;

describe.skipIf(!local)("migration 186 preserves parked queue result invariants in disposable PostgreSQL", () => {
  const database = "migration186_" + randomUUID().replaceAll("-", "");
  let admin: Client | undefined, db: Client | undefined, fixtureUrl: string;
  let created = false;
  const migrations = ["145_browser_worker_queue", "152_ai_apply_queue_routing", "154_browser_worker_working_hours", "165_ae_live_browser_handoff", "170_parked_browser_handoffs"];
  beforeAll(async () => {
    admin = new Client({connectionString:url}); await admin.connect();
    await admin.query(`CREATE DATABASE ${database}`); created=true;
    const target=new URL(url!); target.pathname="/"+database; fixtureUrl=target.toString();
    db=new Client({connectionString:fixtureUrl}); await db.connect();
  });
  beforeEach(async () => {
    // Only our randomly created loopback database is reset; shared public and main are untouched.
    expect((await db!.query("SELECT current_database() AS name")).rows[0].name).toBe(database);
    await db!.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; SET search_path=public;
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE jobs(id uuid PRIMARY KEY);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,applied_at timestamptz);`);
    for (const file of migrations) await db!.query(await readFile("sql/neon_fixes/"+file+".sql","utf8"));
  });
  afterAll(async () => {
    await db?.end();
    if (created) {
      if (!/^migration186_[a-f0-9]{32}$/.test(database)) throw new Error("Unexpected fixture database name");
      await admin!.query(`DROP DATABASE ${database}`);
    }
    await admin?.end();
  });
  async function apply() {
    const source = await readFile(migrationPath,"utf8");
    try { await db!.query(source); } catch (error) { await db!.query("ROLLBACK"); throw error; }
  }
  async function constraints() {
    return (await db!.query(`SELECT conname,convalidated,pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE conrelid='public.browser_worker_queue_jobs'::regclass ORDER BY conname`)).rows;
  }
  async function seed(status="leased") {
    const [candidate,job,app,worker,request,actor,resume,exportId]=Array.from({length:8},()=>randomUUID());
    await db!.query("INSERT INTO candidates VALUES($1)",[candidate]);
    await db!.query("INSERT INTO jobs VALUES($1)",[job]);
    await db!.query("INSERT INTO profiles VALUES($1)",[actor]);
    await db!.query("INSERT INTO applications VALUES($1,$2,$3,'ready_for_application',NULL)",[app,candidate,job]);
    await db!.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Synthetic PC',$2,$3)",[worker,randomUUID().replaceAll("-","").repeat(2),actor]);
    await db!.query(`INSERT INTO browser_worker_queue_jobs
      (id,application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,job_url,expected_dialog_heading,
       job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,status,attempt,
       profile_version,lease_token_hash,lease_expires_at,queue_lane,started_at,completed_at,result,result_hash)
      VALUES($1::uuid,$2,$3,$4,$5,$6,$1::uuid::text,'https://example.test/role','Apply to Example',repeat('a',64),repeat('b',64),
       $7,$8,repeat('c',64),60,$9,1,'v1',repeat('d',64),now()+interval '5 minutes','ai_apply',now(),
       CASE WHEN $9 IN ('queued','leased','parked') THEN NULL ELSE now() END,
       CASE WHEN $9 IN ('queued','leased','parked') THEN NULL ELSE '{"status":"needs_human","reason":"synthetic_stop"}'::jsonb END,
       CASE WHEN $9 IN ('queued','leased','parked') THEN NULL ELSE repeat('e',64) END)`,
      [request,app,candidate,job,worker,actor,exportId,resume,status]);
    return {request,app,candidate,job,worker};
  }
  const park = (request:string) => db!.query("UPDATE browser_worker_queue_jobs SET status='parked',lease_token_hash=NULL,lease_expires_at=NULL WHERE id=$1",[request]);

  it("reproduces the actual legacy-plus-parked constraint conflict before repair", async () => {
    const f=await seed();
    const before=await constraints();
    expect(before.map(row=>row.conname)).toEqual(expect.arrayContaining(["browser_worker_queue_jobs_check1","browser_worker_queue_park_result_check"]));
    await expect(park(f.request)).rejects.toMatchObject({code:"23514",constraint:"browser_worker_queue_jobs_check1"});
    expect((await db!.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1",[f.request])).rows[0].status).toBe("leased");
  });
  it("removes only the obsolete check, preserves all rows/schema guards, and permits a real park UPDATE", async () => {
    const f=await seed();
    const rows=(await db!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q ORDER BY id")).rows;
    const before=await constraints();
    const indexes=(await db!.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexname")).rows;
    const functions=(await db!.query("SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='public'::regnamespace ORDER BY proname")).rows;
    await apply();
    expect(await constraints()).toEqual(before.filter(row=>row.conname!=="browser_worker_queue_jobs_check1"));
    expect((await db!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q ORDER BY id")).rows).toEqual(rows);
    expect((await db!.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexname")).rows).toEqual(indexes);
    expect((await db!.query("SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='public'::regnamespace ORDER BY proname")).rows).toEqual(functions);
    await park(f.request);
    expect((await db!.query("SELECT status,completed_at,result,result_hash FROM browser_worker_queue_jobs WHERE id=$1",[f.request])).rows[0])
      .toEqual({status:"parked",completed_at:null,result:null,result_hash:null});
    expect((await db!.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[f.app])).rows[0])
      .toEqual({application_stage:"ready_for_application",applied_at:null});
    await expect(db!.query("UPDATE browser_worker_queue_jobs SET job_url='https://other.example.test/role' WHERE id=$1",[f.request])).rejects.toThrow(/snapshots are immutable/);
    await expect(db!.query("UPDATE browser_worker_queue_jobs SET profile_version='v2' WHERE id=$1",[f.request])).rejects.toThrow(/profile is pinned/);
  });
  it("retains queued/leased/parked NULL results and terminal non-NULL results, refusing inconsistent rows", async () => {
    await apply();
    for (const status of ["queued","leased","parked","prepared","needs_human","failed","submission_unknown"]) {
      const f=await seed(status);
      const statement=status==="queued" || status==="leased" || status==="parked"
        ? "UPDATE browser_worker_queue_jobs SET completed_at=now(),result='{}'::jsonb,result_hash=repeat('f',64) WHERE id=$1"
        : "UPDATE browser_worker_queue_jobs SET completed_at=NULL,result=NULL,result_hash=NULL WHERE id=$1";
      await expect(db!.query(statement,[f.request])).rejects.toThrow();
    }
    const f=await seed();
    await expect(db!.query("UPDATE browser_worker_queue_jobs SET status='invented' WHERE id=$1",[f.request])).rejects.toMatchObject({code:"23514"});
    await expect(db!.query("UPDATE browser_worker_queue_jobs SET lease_token_hash=NULL WHERE id=$1",[f.request])).rejects.toMatchObject({code:"23514"});
  });
  it("repeats idempotently only when the validated parked replacement remains exact", async () => {
    await apply(); const after=await constraints(); await apply(); expect(await constraints()).toEqual(after);
  });
  it("refuses an unexpected legacy definition without dropping or changing either check", async () => {
    await db!.query("ALTER TABLE browser_worker_queue_jobs DROP CONSTRAINT browser_worker_queue_jobs_check1, ADD CONSTRAINT browser_worker_queue_jobs_check1 CHECK (true)");
    const before=await constraints(); await expect(apply()).rejects.toThrow(/legacy result constraint/); expect(await constraints()).toEqual(before);
  });
  it.each(["missing","wrong","unvalidated"])("refuses a %s parked replacement without changing the legacy check", async kind => {
    await db!.query("ALTER TABLE browser_worker_queue_jobs DROP CONSTRAINT browser_worker_queue_park_result_check");
    if (kind!=="missing") await db!.query(`ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_result_check CHECK ${kind==="wrong"?"(true)":newResultExpression}${kind==="unvalidated"?" NOT VALID":""}`);
    const before=await constraints(); await expect(apply()).rejects.toThrow(/parked result constraint/); expect(await constraints()).toEqual(before);
  });
  it.each(["wrong","unvalidated"])("refuses an absent legacy check if the replacement is %s", async kind => {
    await db!.query("ALTER TABLE browser_worker_queue_jobs DROP CONSTRAINT browser_worker_queue_jobs_check1, DROP CONSTRAINT browser_worker_queue_park_result_check");
    await db!.query(`ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_result_check CHECK ${kind==="wrong"?"(true)":newResultExpression}${kind==="unvalidated"?" NOT VALID":""}`);
    const before=await constraints(); await expect(apply()).rejects.toThrow(/parked result constraint/); expect(await constraints()).toEqual(before);
  });
  it.each(["replacement","legacy"])("refuses whitespace drift inside a quoted %s status literal", async which => {
    const name=which==="replacement"?"browser_worker_queue_park_result_check":"browser_worker_queue_jobs_check1";
    const expression=which==="replacement"
      ? newResultExpression.replaceAll("'parked'","'park ed'")
      : newResultExpression.replaceAll(",'parked'","").replaceAll("'queued'","'q ueued'");
    await db!.query(`ALTER TABLE public.browser_worker_queue_jobs DROP CONSTRAINT ${name}, ADD CONSTRAINT ${name} CHECK ${expression}`);
    const before=await constraints();
    await expect(apply()).rejects.toThrow(which==="replacement"?/parked result constraint/:/legacy result constraint/);
    expect(await constraints()).toEqual(before);
  });
  it("refuses an inherited table layout instead of propagating the constraint drop", async () => {
    await db!.query("CREATE TABLE public.synthetic_inherited_queue () INHERITS(public.browser_worker_queue_jobs)");
    const before=await constraints();
    await expect(apply()).rejects.toThrow(/inheritance or partition layout/);
    expect(await constraints()).toEqual(before);
  });
  it("times out on a competing table lock and rolls back without changing constraints", async () => {
    const other=new Client({connectionString:fixtureUrl}); await other.connect();
    const before=await constraints();
    try {
      await other.query("BEGIN; LOCK TABLE public.browser_worker_queue_jobs IN ACCESS EXCLUSIVE MODE");
      const started=Date.now(); await expect(apply()).rejects.toMatchObject({code:"55P03"}); expect(Date.now()-started).toBeLessThan(8000);
    } finally { await other.query("ROLLBACK"); await other.end(); }
    expect(await constraints()).toEqual(before);
  });
});
