import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ query: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));

import { buildTicketJourney, safeDetail } from "@/server/services/automationJourney";
import { GET } from "@/app/api/automation/tickets/[applicationId]/route";

const APP = "11111111-1111-4111-8111-111111111111";
const AE = "22222222-2222-4222-8222-222222222222";
const OTHER_AE = "33333333-3333-4333-8333-333333333333";

const missingTable = (name: string) => Object.assign(new Error(`relation "${name}" does not exist`), { code: "42P01" });
const appRow = { id: APP, app_number: 7, candidate_id: "c1", candidate_name: "Test Candidate", job_title: "Engineer",
  company: "Acme", stage: "ready_for_application", applied_at: null, ae_applied_at: null };

type Handler = (sql: string, params?: unknown[]) => unknown;
/** Route each query by a distinctive fragment; unmatched journey sources report their table missing. */
function install(handlers: Record<string, Handler | unknown[]>) {
  mocks.query.mockImplementation(async (sql: string, params?: unknown[]) => {
    const text = String(sql);
    for (const [fragment, handler] of Object.entries(handlers)) {
      if (text.includes(fragment)) return typeof handler === "function" ? handler(text, params) : handler;
    }
    if (text.includes("FROM applications a")) return [appRow];
    const table = /FROM (\w+)/.exec(text)?.[1] ?? "unknown";
    throw missingTable(table);
  });
}

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("buildTicketJourney", () => {
  it("returns null for an unknown application", async () => {
    mocks.query.mockResolvedValue([]);
    expect(await buildTicketJourney(APP)).toBeNull();
  });

  it("names every missing table and still returns the application", async () => {
    install({});
    const journey = await buildTicketJourney(APP);
    expect(journey?.application).toMatchObject({ id: APP, appNumber: 7, candidateName: "Test Candidate", stage: "ready_for_application" });
    expect(journey?.entries).toEqual([]);
    expect(journey?.reachedReadyAt).toBeNull();
    expect(journey?.missing).toEqual([
      "ai_apply_agent_runs", "ai_apply_agent_suggestions", "ai_apply_ticket_events", "application_stage_history",
      "browser_handoff_tickets", "browser_worker_queue_handoffs", "browser_worker_queue_jobs",
      "browser_worker_queue_routing_events", "employer_account_recovery_requests",
    ]);
  });

  it("one failing source does not hide the others and is not reported as missing", async () => {
    install({
      "FROM ai_apply_agent_runs": () => { throw Object.assign(new Error("boom"), { code: "XX000" }); },
      "FROM ai_apply_ticket_events": [{ stage: "routing", event_type: "routed", actor_type: "system", automation_id: null,
        payload: {}, created_at: "2026-12-01T10:00:00Z" }],
    });
    const journey = await buildTicketJourney(APP);
    expect(journey?.entries.map(e => e.kind)).toEqual(["ticket_event"]);
    expect(journey?.missing).not.toContain("ai_apply_agent_runs");
  });

  it("orders entries by time, collapses earlier stages and finds the ready time", async () => {
    install({
      "FROM application_stage_history": [
        { from_stage: null, to_stage: "new", changed_at: "2026-12-01T08:00:00Z", changed_by_name: "System", reason: null, source: "migration" },
        { from_stage: "new", to_stage: "ready_for_application", changed_at: "2026-12-01T09:00:00Z", changed_by_name: "Pat", reason: "QC passed", source: "api" },
        { from_stage: "ready_for_application", to_stage: "ready_for_review", changed_at: "2026-12-01T11:00:00Z", changed_by_name: "AI Auto Apply", reason: null, source: "ai_auto_apply" },
      ],
      "FROM ai_apply_ticket_events": [{ stage: "routing", event_type: "routed", actor_type: "system", automation_id: null,
        payload: {}, created_at: "2026-12-01T10:00:00Z" }],
      "FROM browser_worker_queue_routing_events": [{ reason: "automation_paused", created_at: "2026-12-01T09:30:00Z" }],
    });
    const journey = await buildTicketJourney(APP);
    expect(journey?.reachedReadyAt).toBe("2026-12-01T09:00:00.000Z");
    expect(journey?.entries.map(e => [e.at, e.kind])).toEqual([
      ["2026-12-01T08:00:00.000Z", "earlier_stage"],
      ["2026-12-01T09:00:00.000Z", "reached_ready"],
      ["2026-12-01T09:30:00.000Z", "routing_decision"],
      ["2026-12-01T10:00:00.000Z", "ticket_event"],
      ["2026-12-01T11:00:00.000Z", "stage_change"],
    ]);
    expect(journey?.entries[2].detail).toEqual({ reason: "automation_paused" });
  });

  it("never returns question text, answers, emails or links", async () => {
    install({
      "FROM browser_worker_queue_jobs j": [{ id: "j1", status: "needs_human", attempt: 1, queue_lane: "ai_apply", worker_label: "PC 1",
        created_at: "2026-12-01T09:00:00Z", started_at: null, completed_at: "2026-12-01T09:05:00Z",
        result_reason: "missing_required_answers", missing_question_count: 2 }],
      "FROM ai_apply_ticket_events": [{ stage: "answers", event_type: "answered", actor_type: "ae", automation_id: null,
        payload: { answer: "SECRET-ANSWER", fieldValue: "SECRET-VALUE", contact: "me@example.com", link: "https://x.test/reset?t=1",
          note: "SECRET-NOTE", missingQuestionCount: 2, outcome: "ok" }, created_at: "2026-12-01T09:10:00Z" }],
      "FROM ai_apply_agent_runs": [{ automation_id: "ai_apply_answer_matcher", mode: "suggest", outcome: "ok", confidence: "0.91",
        latency_ms: 840, model: "m-1", provider: "p", summary: { matched: 2, answer: "SECRET-ANSWER", text: "x@y.com" },
        created_at: "2026-12-01T09:11:00Z" }],
      "FROM employer_account_recovery_requests": [{ id: "r1", kind: "password_reset", state: "completed",
        failure_reason: "reset link https://x.test/a?code=1", requested_at: "2026-12-01T09:12:00Z" }],
    });
    const journey = await buildTicketJourney(APP);
    const text = JSON.stringify(journey);
    for (const leak of ["SECRET", "example.com", "https://", "x@y.com"]) expect(text).not.toContain(leak);
    const queue = journey?.entries.find(e => e.kind === "queue_job_result");
    expect(queue?.detail).toMatchObject({ reason: "missing_required_answers", missingQuestionCount: 2 });
    expect(journey?.entries.find(e => e.kind === "ticket_event")?.detail).toMatchObject({ missingQuestionCount: 2, outcome: "ok" });
    expect(journey?.entries.find(e => e.kind === "agent_run")?.detail).toMatchObject({ confidence: 0.91, latencyMs: 840, "summary.matched": 2 });
    expect(journey?.entries.find(e => e.kind === "recovery_request")?.detail).toMatchObject({ currentState: "completed", failureReason: "[redacted]" });
  });

  it("adds a final applied entry with its evidence source", async () => {
    install({
      "FROM applications a": [{ ...appRow, stage: "applied", applied_at: "2026-12-01T12:00:00Z" }],
      "FROM application_stage_history": [{ from_stage: "ready_for_application", to_stage: "applied", changed_at: "2026-12-01T12:00:00Z",
        changed_by_name: "AI Auto Apply", reason: "Worker verified", source: "ai_auto_apply" }],
      "FROM audit_logs": [{ evidence_type: "worker_browser", verification_method: null, confirmation_kind: null }],
    });
    const journey = await buildTicketJourney(APP);
    const applied = journey?.entries.at(-1);
    expect(applied).toMatchObject({ kind: "final_applied", source: "applications",
      detail: { evidenceSource: "ai_auto_apply", evidenceType: "worker_browser" } });
  });

  it("safeDetail keeps only scalar, non-sensitive fields", () => {
    expect(safeDetail({ a: 1, b: true, c: "ok", d: null, e: { nested: 1 }, f: [1], password: "x", answerText: "y", total: 3 }))
      .toEqual({ a: 1, b: true, c: "ok", d: null, total: 3 });
  });
});

describe("GET /api/automation/tickets/[applicationId]", () => {
  const call = (id = APP) => GET(new NextRequest(`http://localhost/api/automation/tickets/${id}`), { params: Promise.resolve({ applicationId: id }) });
  const as = (role: string, userId = AE) => mocks.requireUser.mockImplementation(async (roles?: string[]) =>
    roles?.includes(role) ? { context: { profile: { role, user_id: userId } }, response: null }
      : { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) });

  it("rejects other roles before touching the database", async () => {
    as("recruiter");
    expect((await call()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("validates the UUID", async () => {
    as("admin");
    expect((await call("not-a-uuid")).status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it.each(["admin", "manager"])("lets %s see any ticket, no-store", async (role) => {
    as(role);
    install({});
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).journey.application.id).toBe(APP);
  });

  it("lets an AE see only a ticket assigned to them", async () => {
    as("application_engineer");
    install({ "SELECT assigned_to_user_id": [{ assigned_to_user_id: AE }] });
    expect((await call()).status).toBe(200);
  });

  it.each([[OTHER_AE], [null]])("hides tickets assigned to %s from an AE with a 404", async (assignee) => {
    as("application_engineer");
    install({ "SELECT assigned_to_user_id": [{ assigned_to_user_id: assignee }] });
    const response = await call();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 404 for an unknown ticket and 503 when applications is unreadable", async () => {
    as("manager");
    mocks.query.mockResolvedValue([]);
    expect((await call()).status).toBe(404);
    mocks.query.mockRejectedValue(missingTable("applications"));
    expect((await call()).status).toBe(503);
  });
});
