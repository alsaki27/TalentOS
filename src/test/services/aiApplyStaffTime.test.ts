import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffWorkSurface } from "@/components/StaffWorkSurface";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import { activityClock, validInterval } from "@/lib/aiApplyStaffTime";
import { recordStaffInterval, staffTimeReport } from "@/server/services/aiApplyStaffTime";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s:string,p:unknown[]) => (await db.client!.query(s,p)).rows,
  queryOne: async (s:string,p:unknown[]) => (await db.client!.query(s,p)).rows[0] ?? null,
}));

describe("focused ticket work", () => {
  it("preserves the original card when disabled and discloses timing only on a bound run", () => {
    const render = (runId?:string) => renderToStaticMarkup(createElement(StaffWorkSurface,{
      applicationId:randomUUID(),runId,as:"article",className:"ticket",children:"Work",
    }));
    try {
      vi.stubEnv("NEXT_PUBLIC_AI_APPLY_STAFF_TIME",undefined);
      expect(render(randomUUID())).toBe('<article class="ticket">Work</article>');
      vi.stubEnv("NEXT_PUBLIC_AI_APPLY_STAFF_TIME","true");
      expect(render()).not.toContain("Staff timing");
      expect(render(randomUUID())).toContain("Staff timing");
    } finally { vi.unstubAllEnvs(); }
  });
  it("counts only intervals between nearby interactions, closes on blur and drops idle time", () => {
    const spans:number[] = [];
    const clock = activityClock((start,end) => spans.push(end-start));
    clock.touch(0); clock.touch(4000); clock.touch(300000); clock.stop();
    clock.touch(301000); clock.touch(303000); clock.stop(); clock.stop();
    expect(spans).toEqual([4000,0,2000]);
  });
  it("bounds continuous work and rejects unexpected fields and invalid clocks", () => {
    const spans:number[] = [];
    const clock = activityClock((start,end) => spans.push(end-start));
    for(let i=0;i<=300000;i+=5000) clock.touch(i);
    clock.stop();
    expect(Math.max(...spans)).toBeLessThanOrEqual(45000);
    expect(spans.reduce((a,b)=>a+b,0)).toBe(300000);
    const sample = {id:randomUUID(),runId:randomUUID(),start:90000,end:99000};
    expect(validInterval(sample,100000)).toBe(true);
    for(const bad of [{start:0},{end:80000},{end:150000},{start:NaN},{runId:"bad"},{answer:"private"}]) {
      expect(validInterval({...sample,...bad},100000)).toBe(false);
    }
    expect(validInterval(sample,1000000)).toBe(false);
  });
});

const url=process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("staff timing in disposable PostgreSQL", () => {
  const app=randomUUID(), actor=randomUUID(), run=randomUUID(), event=randomUUID(), other=randomUUID();
  const schema="time_fixture_"+randomUUID().replaceAll("-","");
  beforeAll(async () => {
    if(!url || new URL(url).hostname!=="127.0.0.1") throw Error("Loopback only");
    const c = db.client = new Client({connectionString:url});
    await c.connect();
    await c.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE applications(id uuid PRIMARY KEY,applied_at timestamptz,ae_applied_at timestamptz);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid,queue_lane text,created_at timestamptz,
        started_at timestamptz,completed_at timestamptz,status text,result jsonb,browser_policy jsonb);
      CREATE TABLE browser_worker_queue_routing_events(id uuid PRIMARY KEY,application_id uuid,created_at timestamptz,reason text,idempotency_key text DEFAULT 'review');`);
    const migration = await readFile("sql/neon_fixes/202_ai_apply_interventions.sql","utf8");
    await c.query(migration); await c.query(migration);
    await c.query("INSERT INTO applications(id) VALUES($1),($2)",[app,other]);
    await c.query(`INSERT INTO browser_worker_queue_jobs
      SELECT CASE WHEN n=1 THEN $2::uuid ELSE gen_random_uuid() END,$1,'ai_apply',now()-n*interval '1 hour',
        now()-n*interval '1 hour'+interval '2 minutes',now()-n*interval '1 hour'+interval '5 minutes',
        'needs_human','{"reason":"missing_required_answers","candidate":"private"}','{"portal":"greenhouse"}'
      FROM generate_series(1,3) n`,[app,run]);
    await c.query("INSERT INTO browser_worker_queue_routing_events VALUES($1,$2,now()-interval '1 hour','application_route_unresolved')",[event,other]);
  });
  afterAll(async () => {
    if(db.client) { await db.client.query(`DROP SCHEMA ${schema} CASCADE`); await db.client.end(); }
  });
  it("keeps retries on one ticket, deduplicates uploads, excludes overlap and separates waiting and open tickets",async () => {
    const now=Date.now();
    const interval={id:randomUUID(),runId:run,start:now-20000,end:now-10000};
    const save = (id:string, data:typeof interval) => recordStaffInterval(id,actor,"application_engineer",data);
    expect(await save(other,interval)).toBe(false);
    expect(await save(app,interval)).toBe(true);
    expect(await save(app,interval)).toBe(true);
    expect(await save(app,{...interval,start:now-19000})).toBe(false);
    expect(await save(app,{...interval,id:randomUUID(),start:now-15000,end:now-5000})).toBe(true);
    expect(await save(other,{...interval,id:randomUUID(),runId:event})).toBe(true);
    const rows = await staffTimeReport(14);
    expect(rows).toHaveLength(2);
    expect(rows.find(r=>r.applicationId===app)).toMatchObject({attempts:3,activeMs:15000,queueMs:360000,unresolved:true,intervals:2});
    expect(rows.find(r=>r.applicationId===other)).toMatchObject({attempts:0,activeMs:10000,unresolved:true,intervals:1});
    const detail = (await db.client!.query("SELECT * FROM ai_apply_interventions WHERE application_id=$1",[app])).rows;
    expect(detail[0]).toMatchObject({portal:"greenhouse",actor_role:"application_engineer",checkpoint:"preparation",reason_family:"answers"});
    expect(JSON.stringify([rows,detail])).not.toContain("private");
    expect(JSON.stringify(rows)).not.toContain(actor);
    await db.client!.query("DELETE FROM applications WHERE id=$1",[app]);
    expect((await db.client!.query("SELECT * FROM ai_apply_interventions WHERE application_id=$1",[app])).rows).toHaveLength(0);
  });
  it("keeps collection off by default, binds staff identity and requires a manager for reports",async () => {
    const auth=await import("@/lib/auth");
    const { POST }=await import("@/app/api/ai-apply-queue/[id]/staff-time/route");
    const { GET }=await import("@/app/api/ai-apply-queue/staff-time/route");
    const login=vi.spyOn(auth,"requireCurrentUser").mockResolvedValue({
      context:{user:{id:actor},profile:{role:"manager"}} as NonNullable<Awaited<ReturnType<typeof auth.requireCurrentUser>>["context"]>,response:null,
    });
    const now=Date.now();
    const data={id:randomUUID(),runId:event,start:now-1,end:now};
    const post=(body:object=data,origin="http://127.0.0.1")=>POST(new Request("http://127.0.0.1/staff-time",{
      method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(body),
    }),{params:{id:other}});
    try {
      vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true"); vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
      vi.stubEnv("NEXT_PUBLIC_AI_APPLY_STAFF_TIME","true"); vi.stubEnv("AI_APPLY_STAFF_TIME_ENABLED",undefined);
      expect((await post()).status).toBe(404);
      vi.stubEnv("AI_APPLY_STAFF_TIME_ENABLED","true");
      expect((await post(data,"https://other.invalid")).status).toBe(403);
      expect((await post({...data,actorId:randomUUID()})).status).toBe(400);
      expect((await post()).status).toBe(204);
      expect((await db.client!.query("SELECT actor_role,actor_id FROM ai_apply_interventions WHERE id=$1",[data.id])).rows)
        .toEqual([{actor_role:"manager",actor_id:actor}]);
      expect((await GET(new Request("http://127.0.0.1/staff-time?days=99"))).status).toBe(400);
      const response=await GET(new Request("http://127.0.0.1/staff-time"));
      expect(login).toHaveBeenLastCalledWith(["admin","manager"]);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.status).toBe(200);
    } finally { login.mockRestore(); vi.unstubAllEnvs(); }
  });
});
