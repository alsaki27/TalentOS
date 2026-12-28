import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const db = vi.hoisted(()=>({client:null as Client | null}));
vi.mock("@/server/db/neon",()=>({
  query:async(s:string,v:unknown[]) => (await db.client!.query(s,v)).rows,
  queryOne:async(s:string,v:unknown[]) => (await db.client!.query(s,v)).rows[0] ?? null,
}));
import { listApplicationTeamOptions, readCandidateApplicationTeam, saveCandidateApplicationTeam } from "@/server/services/candidateApplicationTeam";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("Candidate application team on disposable PostgreSQL",()=>{
  const schema = "test_team_"+randomUUID().replaceAll("-","");
  const candidate = randomUUID(), other = randomUUID(), manager = randomUUID(), nextManager = randomUUID();
  const grunterA = randomUUID(), grunterB = randomUUID(), inactive = randomUUID(), reviewer = randomUUID();
  beforeAll(async()=>{
    if (!url || new URL(url).hostname!=="127.0.0.1") throw new Error("Disposable loopback database required");
    db.client = new Client({connectionString:url});
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema},pg_catalog;
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean);
      CREATE TABLE audit_logs(actor_user_id uuid, action text, entity_type text, entity_id uuid, metadata jsonb);`);
    const migration = await readFile("sql/neon_fixes/156_candidate_application_team.sql","utf8");
    await db.client.query(migration);
    await db.client.query(migration);
    await db.client.query("INSERT INTO candidates VALUES ($1),($2)",[candidate,other]);
    await db.client.query(`INSERT INTO profiles VALUES
      ($1,'M','manager','application_engineer_manager_reviewer',true),($2,'M2','manager',null,true),
      ($3,'A','application_engineer','application_engineer_grunter',true),($4,'B','application_engineer','application_engineer_grunter',true),
      ($5,'Inactive','application_engineer','application_engineer_grunter',false),($6,'Reviewer','application_engineer','application_engineer_reviewer',true)`,
      [manager,nextManager,grunterA,grunterB,inactive,reviewer]);
  });
  afterAll(async()=>{
    if (db.client) { try { await db.client.query("DROP SCHEMA IF EXISTS "+schema+" CASCADE"); } finally { await db.client.end(); } }
  });
  it("supports multiple active grunters, replaces a manager atomically, and rejects stale or ineligible assignments",async()=>{
    expect(await readCandidateApplicationTeam(candidate)).toEqual({members:[],version:""});
    expect((await listApplicationTeamOptions()).map(o=>o.userId).sort()).toEqual([manager,nextManager,grunterA,grunterB].sort());
    const first = {manager,grunters:[grunterA,grunterB],version:""};
    expect(await saveCandidateApplicationTeam(candidate,first,manager)).toBe("saved");
    const current = await readCandidateApplicationTeam(candidate);
    expect(current?.members.map(m=>m.userId).sort()).toEqual([manager,grunterA,grunterB].sort());
    expect((await readCandidateApplicationTeam(other))?.members).toEqual([]);
    expect(await saveCandidateApplicationTeam(candidate,first,manager)).toBe("saved");
    expect(await saveCandidateApplicationTeam(candidate,{...first,manager:nextManager},manager)).toBe("conflict");
    expect(await saveCandidateApplicationTeam(candidate,{...first,grunters:[inactive],version:current!.version},manager)).toBe("invalid_members");
    expect(await saveCandidateApplicationTeam(candidate,{...first,manager:reviewer,version:current!.version},manager)).toBe("invalid_members");
    expect(await saveCandidateApplicationTeam(candidate,{manager:nextManager,grunters:[grunterB],version:current!.version},manager)).toBe("saved");
    expect((await readCandidateApplicationTeam(candidate))?.members.map(m=>m.userId).sort()).toEqual([nextManager,grunterB].sort());
    expect((await db.client!.query("SELECT * FROM audit_logs")).rowCount).toBe(2);
    await db.client!.query("UPDATE profiles SET is_active=false WHERE user_id=$1",[grunterB]);
    expect((await readCandidateApplicationTeam(candidate))?.members.find(m=>m.userId===grunterB)?.eligible).toBe(false);
  });
  it("preserves existing assignments and supports independent manager slots after upgrade",async()=>{
    const previous = await readCandidateApplicationTeam(candidate);
    const migration = await readFile("sql/neon_fixes/227_candidate_managers.sql","utf8");
    await db.client!.query(migration);
    await db.client!.query(migration);
    expect(await readCandidateApplicationTeam(candidate)).toEqual(previous);
    const admin = randomUUID(), coManager = randomUUID();
    await db.client!.query("INSERT INTO profiles VALUES ($1,'Admin','admin',null,true),($2,'Co','manager','co_manager',true)",
      [admin,coManager]);
    const options = await listApplicationTeamOptions();
    expect(options.filter(m=>m.assignmentRole==="manager").map(m=>m.userId).sort())
      .toEqual([manager,nextManager,reviewer,admin,coManager].sort());
    const both = {manager,secondaryManager:reviewer,grunters:[grunterA],version:""};
    expect(await saveCandidateApplicationTeam(other,both,manager)).toBe("saved");
    const current = await readCandidateApplicationTeam(other);
    expect(current?.members).toContainEqual(expect.objectContaining({userId:reviewer,assignmentRole:"secondary_manager",eligible:true}));
    expect(await saveCandidateApplicationTeam(other,{...both,secondaryManager:manager},manager)).toBe("invalid_members");
    expect(await saveCandidateApplicationTeam(other,{...both,secondaryManager:inactive},manager)).toBe("invalid_members");
    expect(await saveCandidateApplicationTeam(other,{...both,secondaryManager:grunterA,grunters:[]},manager)).toBe("invalid_members");
    expect(await saveCandidateApplicationTeam(other,{...both,secondaryManager:admin},manager)).toBe("conflict");
    expect(await saveCandidateApplicationTeam(other,{manager,grunters:[],version:current!.version},manager)).toBe("conflict");
    const swapped = {...both,manager:reviewer,secondaryManager:manager,version:current!.version};
    expect(await saveCandidateApplicationTeam(other,swapped,manager)).toBe("saved");
    const after = await readCandidateApplicationTeam(other);
    expect(after?.members).toContainEqual(expect.objectContaining({userId:reviewer,assignmentRole:"manager",eligible:true}));
    expect(await saveCandidateApplicationTeam(other,{...swapped,secondaryManager:null,version:after!.version},manager)).toBe("saved");
    expect((await readCandidateApplicationTeam(other))?.members.map(m=>m.userId).sort()).toEqual([reviewer,grunterA].sort());
  });
});
