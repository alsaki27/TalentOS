import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, expect, it, vi } from "vitest";
import { listAutomationActivity } from "@/server/services/automationActivity";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); }
  catch { return false; }
})();
const schema = `automation_activity_${randomUUID().replaceAll("-", "")}`;

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!explicitlyLocal) return;
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await client.end();
});

it.skipIf(!explicitlyLocal)("returns an empty list before the table exists, then newest-first filtered events", async () => {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    const url = new URL(localUrl);
    url.searchParams.set("options", `-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL", url.toString());
    vi.spyOn(console, "error").mockImplementation(() => {});
    await client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE ai_automations(id text PRIMARY KEY,label text,description text,group_label text,is_active boolean DEFAULT true);`);
    expect(await listAutomationActivity({})).toEqual([]);

    await client.query(readFileSync("sql/neon_fixes/175_ai_apply_ticket_timeline_outbox.sql", "utf8"));
    const [appA, appB, candA, candB] = Array.from({ length: 4 }, () => randomUUID());
    const insert = (app: string, cand: string, type: string, ago: string, payload: object = {}, automation: string | null = null) =>
      client.query(`INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,automation_id,payload,created_at)
        VALUES($1,$2,'routing',$3,'agent',$4,$5,now()-interval '${ago}')`, [app, cand, type, automation, JSON.stringify(payload)]);
    await insert(appA, candA, "first", "3 hours");
    await insert(appA, candA, "second", "2 hours", { reasonCode: "captcha" }, "ai_apply_blocker_triage");
    await insert(appB, candB, "third", "1 hour");
    await insert(appB, candA, "fourth", "30 minutes");

    const all = await listAutomationActivity({});
    expect(all.map((e) => e.eventType)).toEqual(["fourth", "third", "second", "first"]);
    expect(all[2]).toMatchObject({
      applicationId: appA, candidateId: candA, stage: "routing", actorType: "agent",
      automationId: "ai_apply_blocker_triage", payload: { reasonCode: "captcha" },
    });
    expect(typeof all[0].createdAt).toBe("string");
    expect((await listAutomationActivity({ applicationId: appA })).map((e) => e.eventType)).toEqual(["second", "first"]);
    expect((await listAutomationActivity({ candidateId: candB })).map((e) => e.eventType)).toEqual(["third"]);
    expect((await listAutomationActivity({ applicationId: appB, candidateId: candA })).map((e) => e.eventType)).toEqual(["fourth"]);
    expect((await listAutomationActivity({ limit: 2 })).map((e) => e.eventType)).toEqual(["fourth", "third"]);
    expect(await listAutomationActivity({ applicationId: randomUUID() })).toEqual([]);
  } finally {
    await client.end();
  }
});
