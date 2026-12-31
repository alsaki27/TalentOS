// Route guards and redaction for the staff call API, with the database mocked.
// Who sees which rows is proven against a real database in callAccess.postgres.test.ts.
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), query: vi.fn(), queryOne: vi.fn(), execute: vi.fn(),
  audit: vi.fn(), readCallAudio: vi.fn(), queueCallEmail: vi.fn(), cancelCallEmail: vi.fn(), sendCallAccessEmail: vi.fn(), resendCallEmail: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ ALL_USER_ROLES: ["admin", "manager", "application_engineer"], requireCurrentUser: mocks.requireCurrentUser }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/repositories/aiAdminAuditRepository", () => ({ recordAuditEvent: mocks.audit }));
vi.mock("@/server/services/callAudio", () => ({ readCallAudio: mocks.readCallAudio }));
vi.mock("@/server/services/callEmail", () => ({
  queueCallEmail: mocks.queueCallEmail, cancelCallEmail: mocks.cancelCallEmail, sendCallAccessEmail: mocks.sendCallAccessEmail,
  resendCallEmail: mocks.resendCallEmail,
}));

import { GET as list } from "@/app/api/calls/route";
import { GET as detail } from "@/app/api/calls/[id]/route";
import { GET as audio } from "@/app/api/calls/[id]/audio/route";
import { POST as match } from "@/app/api/calls/[id]/match/route";
import { POST as action } from "@/app/api/calls/[id]/actions/[actionId]/route";

import { GET as directory } from "@/app/api/calls/directory/route";
import { POST as requestAccess } from "@/app/api/calls/[id]/access-request/route";
import { GET as accessQueue } from "@/app/api/calls/access-requests/route";
import { POST as decideAccess } from "@/app/api/calls/access-requests/[requestId]/route";

const CALL = "11111111-1111-4111-8111-111111111111";
const PERSON = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
const params = { params: { id: CALL } };
const get = (path: string, headers?: Record<string, string>) => new Request(`http://test${path}`, { headers });
const post = (body: unknown) => new Request("http://test", { method: "POST", body: JSON.stringify(body) });
const signIn = (role: string) => mocks.requireCurrentUser.mockResolvedValue({
  context: { user: { id: PERSON, email: "staff@example.test" }, profile: { role, role_variant: null } }, response: null,
});
// A row carrying everything, as if a query had selected too much.
const row = {
  id: CALL, title: "Made-up call", started_at: null, duration_ms: "1000", processing_state: "ready",
  candidate_id: PERSON, candidate_name: "Test Person", attendees: [], has_audio: true,
  proposed_candidate_id: "SECRET-PROPOSAL", proposed_candidate_name: "SECRET-NAME", match_reason: "SECRET-REASON",
  processing_error: "SECRET-ERROR", sharepoint_url: "https://example.test/SECRET", audio_object_key: "calls/SECRET",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockResolvedValue([]);
  mocks.execute.mockResolvedValue({ rowCount: 1 });
});

describe("signed out", () => {
  test("every route refuses before touching data", async () => {
    mocks.requireCurrentUser.mockImplementation(async () => ({ context: null, response: new Response(null, { status: 401 }) }));
    for (const res of [
      await list(get("/api/calls")), await detail(get("/x"), params), await audio(get("/x"), params),
      await match(post({ action: "unmatch" }), params), await action(post({ state: "approved" }), { params: { id: CALL, actionId: ITEM } }),
      await directory(get("/x")), await requestAccess(post({}), params), await accessQueue(get("/x")),
      await decideAccess(post({ action: "approve" }), { params: { requestId: ITEM } }),
    ]) expect(res.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.queryOne).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

describe.each(["manager", "application_engineer"])("%s", (role) => {
  beforeEach(() => signIn(role));

  test("list is filtered and carries no admin fields", async () => {
    mocks.queryOne.mockResolvedValue({ total: 1 });
    mocks.query.mockResolvedValue([row]);
    const res = await list(get("/api/calls?queue=unmatched"));
    expect(await res.text()).not.toContain("SECRET");
    const sql = mocks.query.mock.calls[0][0];
    expect(sql).toContain("r.match_state = 'confirmed'");
    expect(sql).not.toContain("proposed_candidate_id");
    expect(sql).not.toContain("<> 'confirmed'");
  });

  test("detail carries no admin fields or hypotheses, and is audited", async () => {
    mocks.queryOne.mockResolvedValueOnce(row).mockResolvedValueOnce(null);
    mocks.query.mockResolvedValueOnce([{ segment_id: "s1", start_ms: "0", end_ms: "10", hypotheses: [{ text: "SECRET-HYPOTHESIS" }] }]);
    const res = await detail(get("/x"), params);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("SECRET");
    const sql = [...mocks.query.mock.calls, ...mocks.queryOne.mock.calls].map((c) => c[0]).join("\n");
    expect(sql).not.toMatch(/hypotheses|proposed_candidate_id|call_emails/);
    expect(sql).toContain("state <> 'dismissed'");
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "call_viewed", actorUserId: PERSON }));
  });

  test("a hidden call is 404 for detail and audio, with no storage read", async () => {
    mocks.queryOne.mockResolvedValue(null);
    expect((await detail(get("/x"), params)).status).toBe(404);
    expect((await audio(get("/x"), params)).status).toBe(404);
    expect(mocks.readCallAudio).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  test("admin changes are refused: 404 when hidden, 403 when visible", async () => {
    for (const [visible, status] of [[null, 404], [{ ok: 1 }, 403]] as const) {
      mocks.queryOne.mockResolvedValue(visible);
      expect((await match(post({ action: "confirm", candidateId: PERSON }), params)).status).toBe(status);
      expect((await action(post({ state: "approved" }), { params: { id: CALL, actionId: ITEM } })).status).toBe(status);
    }
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.queueCallEmail).not.toHaveBeenCalled();
    expect(mocks.cancelCallEmail).not.toHaveBeenCalled();
  });
});

describe("audio", () => {
  test("passes the Range header through and audits each request", async () => {
    signIn("admin");
    mocks.queryOne.mockResolvedValue({ audio_object_key: "calls/demo" });
    mocks.readCallAudio.mockResolvedValue({ body: "ab", status: 206, headers: { "Content-Range": "bytes 0-1/9" } });
    const res = await audio(get("/x", { range: "bytes=0-1" }), params);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-1/9");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.readCallAudio).toHaveBeenCalledWith("calls/demo", "bytes=0-1");
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "call_audio_viewed" }));
  });
});

describe("admin decisions", () => {
  beforeEach(() => signIn("admin"));

  test("confirm saves the candidate then queues the email", async () => {
    mocks.queryOne.mockResolvedValue({ ok: 1 });
    expect((await match(post({ action: "confirm", candidateId: PERSON }), params)).status).toBe(200);
    expect(mocks.execute.mock.calls[1][1]).toEqual([CALL, "candidate", "confirmed", PERSON, PERSON, null]);
    expect(mocks.queueCallEmail).toHaveBeenCalledWith(CALL);
  });

  test.each(["internal", "unmatch"])("%s clears the candidate and cancels the email", async (kind) => {
    expect((await match(post({ action: kind }), params)).status).toBe(200);
    expect(mocks.execute.mock.calls[1][1][3]).toBeNull();
    expect(mocks.execute.mock.calls[0][0]).toContain("state = 'revoked'");
    expect(mocks.cancelCallEmail).toHaveBeenCalledWith(CALL);
    expect(mocks.queueCallEmail).not.toHaveBeenCalled();
  });

  test.each([["outreach", 1], ["exec", 0]])("the %s category is admin only and queues %i email", async (category, queued) => {
    expect((await match(post({ action: "category", category }), params)).status).toBe(200);
    expect(mocks.execute.mock.calls[1][1]).toEqual([CALL, "internal", "unmatched", null, PERSON, category]);
    expect(mocks.cancelCallEmail).toHaveBeenCalledWith(CALL);
    expect(mocks.queueCallEmail).toHaveBeenCalledTimes(queued);
  });

  test("an unknown category changes nothing", async () => {
    expect((await match(post({ action: "category", category: "secret" }), params)).status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  test("bad input changes nothing", async () => {
    mocks.queryOne.mockResolvedValue(null);
    expect((await match(post({ action: "confirm", candidateId: PERSON }), params)).status).toBe(400);
    expect((await match(post({ action: "nope" }), params)).status).toBe(400);
    expect((await action(post({ state: "proposed" }), { params: { id: CALL, actionId: ITEM } })).status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  test("resend answers 409 when no email failed", async () => {
    mocks.resendCallEmail.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await match(post({ action: "resend" }), params)).status).toBe(409);
    expect((await match(post({ action: "resend" }), params)).status).toBe(200);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  test("an action item from another call is 404", async () => {
    mocks.execute.mockResolvedValue({ rowCount: 0 });
    expect((await action(post({ state: "approved" }), { params: { id: CALL, actionId: ITEM } })).status).toBe(404);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("requesting access", () => {
  const decide = (action: string) => decideAccess(post({ action }), { params: { requestId: ITEM } });

  test("the directory returns only when, length, type and the viewer's own request", async () => {
    signIn("application_engineer");
    mocks.queryOne.mockResolvedValue({ total: 1 });
    mocks.query.mockResolvedValue([{ ...row, kind: "unknown", request_state: "pending" }]);
    const body = await (await directory(get("/x"))).json();
    expect(body.calls).toEqual([{ id: CALL, startedAt: null, durationMs: 1000, type: "unsorted", requestState: "pending" }]);
    expect(mocks.query.mock.calls[0][0]).not.toMatch(/title|candidate_id AS|\.name|attendees|call_segments|call_minutes|JOIN candidates/);
  });

  test.each(["manager", "application_engineer"])("%s cannot see or decide requests", async (role) => {
    signIn(role);
    expect((await accessQueue(get("/x"))).status).toBe(403);
    expect((await decide("approve")).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.queryOne).not.toHaveBeenCalled();
    expect(mocks.sendCallAccessEmail).not.toHaveBeenCalled();
  });

  test("a revoked request cannot be re-opened", async () => {
    signIn("application_engineer");
    mocks.queryOne.mockResolvedValueOnce({ ok: 1 }).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect((await requestAccess(post({}), params)).status).toBe(409);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  test("approval stands when the email fails", async () => {
    signIn("admin");
    mocks.queryOne.mockResolvedValue({ call_id: CALL, user_id: PERSON });
    mocks.sendCallAccessEmail.mockRejectedValue(new Error("mail down"));
    const res = await decide("approve");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "approved", emailError: true });
    expect(mocks.sendCallAccessEmail).toHaveBeenCalledWith(ITEM);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
  });

  test.each([[{ sent: false, error: "rejected" }, true], [{ sent: false }, false], [{ sent: true }, false]])(
    "email result %o", async (result, emailError) => {
      const emailSent = result.sent;
      signIn("admin");
      mocks.queryOne.mockResolvedValue({ call_id: CALL, user_id: PERSON });
      mocks.sendCallAccessEmail.mockResolvedValue(result);
      expect(await (await decide("approve")).json()).toMatchObject({ emailError, emailSent });
    });

  test.each(["deny", "revoke"])("%s sends no email", async (action) => {
    signIn("admin");
    mocks.queryOne.mockResolvedValue({ call_id: CALL, user_id: PERSON });
    expect((await decide(action)).status).toBe(200);
    expect(mocks.sendCallAccessEmail).not.toHaveBeenCalled();
  });
});
