// Who sees which call, run against a disposable local PostgreSQL with made-up rows:
//   CALL_TEST_DATABASE_URL=postgres://... npx vitest run src/test/calls
// Never point this at a shared database: it creates and drops tables.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const url = process.env.CALL_TEST_DATABASE_URL;
const db = vi.hoisted(() => ({ client: null as any, viewer: null as any }));
const mail = vi.hoisted(() => ({ isGraphMailConfigured: () => true, sendGraphMail: vi.fn(async (_message: any) => ({ success: true })) }));
const ai = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/msGraphMail", () => mail);
vi.mock("@/lib/ai/routing", () => ({
  assertNotTruncated: () => {},
  classifyAiErrorCode: () => "server_error",
  callWithUsageTracking: async (_id: string, _ctx: unknown, fn: (provider: unknown) => unknown) =>
    ({ result: await fn({ send: ai.send }), providerName: "mock", model: "mock-model" }),
}));
vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, params: unknown[]) => (await db.client.query(sql, params)).rows,
  queryOne: async (sql: string, params: unknown[]) => (await db.client.query(sql, params)).rows[0] ?? null,
  execute: async (sql: string, params: unknown[]) => ({ rowCount: (await db.client.query(sql, params)).rowCount }),
}));
vi.mock("@/lib/auth", () => ({
  ALL_USER_ROLES: ["admin", "manager", "application_engineer"],
  requireCurrentUser: async () => ({ context: db.viewer, response: null }),
}));
vi.mock("@/server/repositories/aiAdminAuditRepository", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/server/services/callAudio", () => ({ readCallAudio: async () => ({ body: "x", status: 200, headers: {} }) }));
vi.mock("@/server/services/callEmail", async (original) => ({ ...(await original<object>()), queueCallEmail: vi.fn(), cancelCallEmail: vi.fn(), sendCallAccessEmail: vi.fn(async () => ({ sent: false })), resendCallEmail: vi.fn() }));

import { GET as list } from "@/app/api/calls/route";
import { GET as detail } from "@/app/api/calls/[id]/route";
import { GET as audio } from "@/app/api/calls/[id]/audio/route";
import { POST as match } from "@/app/api/calls/[id]/match/route";

import { GET as directory } from "@/app/api/calls/directory/route";
import { POST as requestAccess } from "@/app/api/calls/[id]/access-request/route";
import { GET as accessQueue } from "@/app/api/calls/access-requests/route";
import { POST as decideAccess } from "@/app/api/calls/access-requests/[requestId]/route";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, MANAGER, ASSIGNED_AM, ASSIGNED_AE, OTHER_AE] = [1, 2, 3, 4, 5].map(id);
const [CAND_A, CAND_B] = [11, 12].map(id);
const [CONFIRMED_A, CONFIRMED_B, PROPOSED_A, INTERNAL, UNMATCHED] = [21, 22, 23, 24, 25].map(id);
const ALL = [CONFIRMED_A, CONFIRMED_B, PROPOSED_A, INTERNAL, UNMATCHED];
const PEOPLE: [string, string, string, string | null][] = [
  ["admin", ADMIN, "admin", null],
  ["manager", MANAGER, "manager", null],
  ["assigned account manager", ASSIGNED_AM, "application_engineer", "application_engineer_manager_reviewer"],
  ["assigned AE", ASSIGNED_AE, "application_engineer", "application_engineer_grunter"],
  ["unassigned AE", OTHER_AE, "application_engineer", "application_engineer_grunter"],
];

function signIn(userId: string) {
  const [, , role, variant] = PEOPLE.find((p) => p[1] === userId)!;
  db.viewer = { user: { id: userId, email: null }, profile: { role, role_variant: variant } };
}
const get = (query = "") => new Request(`http://test/api/calls${query}`);
const listed = async (query = "") => (await (await list(get(query))).json()).calls.map((c: any) => c.id).sort();

describe.skipIf(!url)("call visibility", () => {
  beforeAll(async () => {
    const { default: pg } = await import("pg");
    db.client = new pg.Client({ connectionString: url });
    await db.client.connect();
    const sql = (file: string) => readFileSync(path.resolve(__dirname, "../../../sql/neon_fixes", file), "utf8");
    await db.client.query(`DROP SCHEMA IF EXISTS call_test CASCADE; CREATE SCHEMA call_test; SET search_path = call_test, public;
      CREATE TABLE profiles (user_id uuid PRIMARY KEY, role text, role_variant text, is_active boolean DEFAULT true,
        display_name text, email text);
      CREATE TABLE candidates (id uuid PRIMARY KEY, name text);`);
    // The team table and eligibility function, without the rest of that migration.
    const team = sql("156_candidate_application_team.sql");
    await db.client.query(team.slice(team.indexOf("CREATE TABLE"), team.indexOf("-- Serialize replacements")));
    await db.client.query(sql("231_call_intelligence.sql"));
    // Twice, because it must be safe to rerun.
    await db.client.query(sql("233_call_categories.sql"));
    await db.client.query(sql("233_call_categories.sql"));
    for (const [, userId, role, variant] of PEOPLE) {
      await db.client.query("INSERT INTO profiles (user_id, role, role_variant) VALUES ($1,$2,$3)", [userId, role, variant]);
    }
    await db.client.query("INSERT INTO candidates VALUES ($1,'Candidate A'), ($2,'Candidate B')", [CAND_A, CAND_B]);
    await db.client.query(
      "INSERT INTO candidate_application_team (candidate_id, user_id, assignment_role) VALUES ($1,$2,'manager'), ($1,$3,'grunter')",
      [CAND_A, ASSIGNED_AM, ASSIGNED_AE]);
    const calls = [
      [CONFIRMED_A, "candidate", "confirmed", CAND_A, null],
      [CONFIRMED_B, "candidate", "confirmed", CAND_B, null],
      [PROPOSED_A, "candidate", "proposed", null, CAND_A],
      [INTERNAL, "internal", "unmatched", null, null],
      [UNMATCHED, "unknown", "unmatched", null, null],
    ];
    for (const [callId, kind, state, candidate, proposed] of calls) {
      await db.client.query(
        `INSERT INTO call_records (id, source_key, title, kind, match_state, candidate_id, proposed_candidate_id, processing_state, audio_object_key)
         VALUES ($1::uuid, $1::text, 'Made-up call', $2, $3, $4, $5, 'ready', 'calls/demo')`,
        [callId, kind, state, candidate, proposed]);
    }
  });
  afterAll(async () => {
    if (!db.client) return;
    await db.client.query("DROP SCHEMA IF EXISTS call_test CASCADE");
    await db.client.end();
  });

  test.each([
    [ADMIN, ALL],
    [MANAGER, [CONFIRMED_A, CONFIRMED_B]],
    [ASSIGNED_AM, [CONFIRMED_A]],
    [ASSIGNED_AE, [CONFIRMED_A]],
    [OTHER_AE, []],
  ] as [string, string[]][])("viewer %s: list, detail and audio agree", async (viewer, allowed) => {
    signIn(viewer);
    expect(await listed()).toEqual([...allowed].sort());
    for (const callId of ALL) {
      const status = allowed.includes(callId) ? 200 : 404;
      expect((await detail(get(), { params: { id: callId } })).status).toBe(status);
      expect((await audio(get(), { params: { id: callId } })).status).toBe(status);
    }
  });

  test("a candidate filter never widens access", async () => {
    signIn(OTHER_AE);
    expect(await listed(`?candidateId=${CAND_A}`)).toEqual([]);
    signIn(ASSIGNED_AE);
    expect(await listed(`?candidateId=${CAND_B}`)).toEqual([]);
  });

  test("only admins get the matching queue", async () => {
    signIn(ADMIN);
    expect(await listed("?queue=unmatched")).toEqual([PROPOSED_A, UNMATCHED].sort());
    signIn(ASSIGNED_AE);
    expect(await listed("?queue=unmatched")).toEqual([CONFIRMED_A]);
  });

  test("confirming opens a call to the team and unmatching closes it", async () => {
    const post = (body: unknown) => new Request("http://test", { method: "POST", body: JSON.stringify(body) });
    signIn(ADMIN);
    expect((await match(post({ action: "confirm", candidateId: CAND_A }), { params: { id: PROPOSED_A } })).status).toBe(200);
    signIn(ASSIGNED_AE);
    expect(await listed()).toContain(PROPOSED_A);
    signIn(ADMIN);
    await match(post({ action: "unmatch" }), { params: { id: PROPOSED_A } });
    signIn(ASSIGNED_AE);
    expect((await detail(get(), { params: { id: PROPOSED_A } })).status).toBe(404);
  });

  test("a grant opens only that call, only for that person, until revoked", async () => {
    const post = (body: unknown) => new Request("http://test", { method: "POST", body: JSON.stringify(body) });
    const ask = (callId: string) => requestAccess(post({ note: "Made-up reason" }), { params: { id: callId } });
    const hidden = async () => (await (await directory(get())).json()).calls;
    const decide = async (requestId: string, action: string) =>
      (await decideAccess(post({ action }), { params: { requestId } })).status;

    signIn(OTHER_AE);
    expect((await hidden()).map((c: any) => c.id).sort()).toEqual([...ALL].sort());
    expect((await ask(INTERNAL)).status).toBe(200);
    expect((await hidden()).find((c: any) => c.id === INTERNAL).requestState).toBe("pending");
    expect(await listed()).toEqual([]);

    signIn(ADMIN);
    const [pending] = (await (await accessQueue(get())).json()).requests;
    expect(pending.callId).toBe(INTERNAL);
    expect(await decide(pending.id, "approve")).toBe(200);

    signIn(OTHER_AE);
    expect(await listed()).toEqual([INTERNAL]);
    expect((await detail(get(), { params: { id: INTERNAL } })).status).toBe(200);
    expect((await audio(get(), { params: { id: INTERNAL } })).status).toBe(200);
    expect((await detail(get(), { params: { id: UNMATCHED } })).status).toBe(404);
    expect((await hidden()).map((c: any) => c.id)).not.toContain(INTERNAL);
    expect((await ask(INTERNAL)).status).toBe(409);

    // The grant is personal, and adds to what a team member already sees.
    signIn(ASSIGNED_AE);
    expect(await listed()).toEqual([CONFIRMED_A]);

    // An inactive profile loses the grant.
    await db.client.query("UPDATE profiles SET is_active = false WHERE user_id = $1", [OTHER_AE]);
    signIn(OTHER_AE);
    expect(await listed()).toEqual([]);
    await db.client.query("UPDATE profiles SET is_active = true WHERE user_id = $1", [OTHER_AE]);

    signIn(ADMIN);
    expect(await decide(pending.id, "revoke")).toBe(200);
    signIn(OTHER_AE);
    expect((await detail(get(), { params: { id: INTERNAL } })).status).toBe(404);
    expect((await ask(INTERNAL)).status).toBe(409);
    expect((await hidden()).find((c: any) => c.id === INTERNAL).requestState).toBe("revoked");
  });

  test("a call whose candidate was deleted goes back to the admin's queue and is closed to staff", async () => {
    await db.client.query("DELETE FROM candidates WHERE id = $1", [CAND_B]);
    signIn(ADMIN);
    expect(await listed("?queue=unmatched")).toContain(CONFIRMED_B);
    signIn(MANAGER);
    expect(await listed()).not.toContain(CONFIRMED_B);
  });

  test("a call still being uploaded is not offered to staff", async () => {
    await db.client.query("UPDATE call_records SET processing_state = 'receiving' WHERE id = $1", [UNMATCHED]);
    signIn(OTHER_AE);
    expect((await (await directory(get())).json()).calls.map((c: any) => c.id)).not.toContain(UNMATCHED);
    await db.client.query("UPDATE call_records SET processing_state = 'ready' WHERE id = $1", [UNMATCHED]);
  });

  test("the directory never carries title, candidate or content", async () => {
    signIn(OTHER_AE);
    const body = await (await directory(get())).json();
    for (const call of body.calls) {
      expect(Object.keys(call).sort()).toEqual(["durationMs", "id", "requestState", "startedAt", "type"]);
    }
    expect(JSON.stringify(body)).not.toMatch(/Made-up call|Candidate [AB]/);
  });
  // The real email, processing and end-of-day queries, against the real tables.
  test("an outreach call gets its own minutes, emails outreach@ once, and leaves the admin list", async () => {
    vi.stubEnv("CALL_EMAIL_ENABLED", "true");
    const emails = await vi.importActual<typeof import("@/server/services/callEmail")>("@/server/services/callEmail");
    const { runCallProcessing } = await import("@/server/services/callProcessing");
    const { sendCallDigest } = await import("@/server/services/callDigest");
    const evening = new Date("2026-12-31T23:05:00Z");
    const one = async (sql: string) => (await db.client.query(sql, [UNMATCHED])).rows[0];
    await db.client.query("UPDATE profiles SET email = 'admin@example.com' WHERE user_id = $1", [ADMIN]);
    await db.client.query(`INSERT INTO call_segments (call_id, segment_id, start_ms, end_ms, final_text, english_text, language)
      VALUES ($1, 's1', 0, 1000, 'What does it cost?', 'What does it cost?', 'en')`, [UNMATCHED]);
    await db.client.query("INSERT INTO call_minutes (call_id, overview) VALUES ($1, 'Team minutes')", [UNMATCHED]);
    await db.client.query("INSERT INTO call_action_items (call_id, position, description) VALUES ($1, 1, 'Old task')", [UNMATCHED]);

    await sendCallDigest(evening);
    await sendCallDigest(evening);
    expect(mail.sendGraphMail).toHaveBeenCalledTimes(1);
    expect(mail.sendGraphMail.mock.calls[0][0]).toMatchObject({ to: "admin@example.com" });
    expect(mail.sendGraphMail.mock.calls[0][0].html).toContain(UNMATCHED);
    mail.sendGraphMail.mockClear();

    signIn(ADMIN);
    const sorted = await match(new Request("http://test", { method: "POST", body: JSON.stringify({ action: "category", category: "outreach" }) }),
      { params: { id: UNMATCHED } });
    expect(sorted.status).toBe(200);
    expect(await listed("?queue=unmatched")).not.toContain(UNMATCHED);
    expect((await one("SELECT processing_state FROM call_records WHERE id = $1")).processing_state).toBe("queued");

    // The route's own queueing is stubbed here, so queue with the real query. Nothing leaves while minutes are stale.
    await emails.queueCallEmail(UNMATCHED);
    await emails.sendPendingCallEmails();
    expect(mail.sendGraphMail).not.toHaveBeenCalled();

    const answer = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
    ai.send.mockResolvedValueOnce(answer({ category: "outreach" })).mockResolvedValueOnce(answer({
      overview: "A prospect asked about price.", points: [], decisions: [], open_questions: [], action_items: [],
    }));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(await one("SELECT style, overview FROM call_minutes WHERE call_id = $1"))
      .toEqual({ style: "consultation", overview: "A prospect asked about price." });
    expect((await one("SELECT count(*)::int AS n FROM call_action_items WHERE call_id = $1")).n).toBe(0);

    await emails.sendPendingCallEmails();
    await emails.sendPendingCallEmails();
    expect(mail.sendGraphMail).toHaveBeenCalledTimes(1);
    expect(mail.sendGraphMail.mock.calls[0][0]).toMatchObject({ to: "outreach@skarion.com" });
    signIn(OTHER_AE);
    expect((await detail(get(), { params: { id: UNMATCHED } })).status).toBe(404);
    vi.unstubAllEnvs();
  });
});
