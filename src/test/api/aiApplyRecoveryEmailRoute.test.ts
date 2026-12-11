import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/[id]/recovery-email/route";

const current = vi.hoisted(() => vi.fn());
const locate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"], requireCurrentUser: current }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => ({ locateEmployerAccountRecoveryEmail: locate }));

const ticketId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sourceObservationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mailboxAccountId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const get = (query = `sourceObservationId=${sourceObservationId}&mailboxAccountId=${mailboxAccountId}`, id = ticketId) =>
  GET(new Request(`http://localhost/api/ai-apply-queue/${id}/recovery-email?${query}`), { params: { id } });

beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  current.mockResolvedValue({ response: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("requires staff authorization before any mailbox lookup", async () => {
  for (const status of [401, 403]) {
    current.mockResolvedValueOnce({ response: new Response(null, { status }) });
    expect((await get()).status).toBe(status);
  }
  expect(current).toHaveBeenCalledWith(["admin", "manager", "application_engineer"]);
  expect(locate).not.toHaveBeenCalled();
});

it("requires one exact UUID for the ticket, source event, and mailbox", async () => {
  for (const [query, id] of [
    ["", ticketId],
    [`sourceObservationId=${sourceObservationId}`, ticketId],
    [`sourceObservationId=${sourceObservationId}&mailboxAccountId=bad`, ticketId],
    [`sourceObservationId=${sourceObservationId}&sourceObservationId=${sourceObservationId}&mailboxAccountId=${mailboxAccountId}`, ticketId],
    [`sourceObservationId=${sourceObservationId}&mailboxAccountId=${mailboxAccountId}&token=secret`, ticketId],
    [`sourceObservationId=${sourceObservationId}&mailboxAccountId=${mailboxAccountId}`, "bad"],
  ]) {
    expect((await get(query, id)).status).toBe(400);
  }
  expect(locate).not.toHaveBeenCalled();
});

it("returns only allowlisted metadata and a private response", async () => {
  const evidence = { gmailMessageId: "a1b2c3", mailboxAccountId, ticketId, sourceObservationId,
    portalDomain: "jobs.example.test", recipient: "one@jobs.example.test", sender: "no-reply@jobs.example.test",
    subject: "password_reset", receivedAt: "2026-12-10T15:01:00.000Z",
    body: "Secret reset link", otp: "123456", resetLink: "https://example.test/secret", token: "secret" };
  locate.mockResolvedValue({ status: "verified", evidence });
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store, private");
  expect(await response.json()).toEqual({ status: "verified", evidence: {
    gmailMessageId: evidence.gmailMessageId, mailboxAccountId, ticketId, sourceObservationId,
    portalDomain: evidence.portalDomain, recipient: evidence.recipient, sender: evidence.sender,
    subject: evidence.subject, receivedAt: evidence.receivedAt,
  } });
  expect(locate).toHaveBeenCalledWith({ ticketId, sourceObservationId, mailboxAccountId });
});

it("does not include provider text in unverified or unavailable replies", async () => {
  locate.mockResolvedValueOnce({ status: "unverified", body: "secret" });
  locate.mockResolvedValueOnce({ status: "unavailable", error: "provider token secret" });
  expect(await (await get()).json()).toEqual({ status: "unverified" });
  expect(await (await get()).json()).toEqual({ status: "unavailable" });
});

it("rejects a raw subject or evidence tied to another ticket", async () => {
  const base = { gmailMessageId: "a1b2c3", mailboxAccountId, ticketId, sourceObservationId,
    portalDomain: "jobs.example.test", recipient: "one@jobs.example.test", sender: "no-reply@jobs.example.test",
    subject: "password_reset", receivedAt: "2026-12-10T15:01:00.000Z" };
  locate.mockResolvedValueOnce({ status: "verified", evidence: { ...base, subject: "Your reset code is 123456" } });
  locate.mockResolvedValueOnce({ status: "verified", evidence: { ...base, ticketId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" } });
  expect(await (await get()).json()).toEqual({ status: "unverified" });
  expect(await (await get()).json()).toEqual({ status: "unverified" });
});
