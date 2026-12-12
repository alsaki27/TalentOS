import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/[id]/account-review/route";

const current = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"], requireCurrentUser: current }));
vi.mock("@/server/services/employerAccountTicketReviewService", () => ({ readEmployerAccountTicketReviewContext: read,
  recordEmployerAccountTicketReview: vi.fn() }));
const ticketId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const get = () => GET(new Request(`http://localhost/api/ai-apply-queue/${ticketId}/account-review`), { params: { id: ticketId } });

beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  current.mockResolvedValue({ response: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("staff access is required before returning the ticket-scoped mailbox choices", async () => {
  current.mockResolvedValueOnce({ response: new Response(null, { status: 403 }) });
  expect((await get()).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValue({ portal: { origin: "https://jobs.ashbyhq.com", key: "https://jobs.ashbyhq.com/acme" },
    observations: [], reviews: [], mailboxes: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "one@example.test" }] });
  const response = await get();
  expect(response.headers.get("cache-control")).toBe("no-store, private");
  expect((await response.json()).mailboxes).toEqual([{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "one@example.test" }]);
  expect(read).toHaveBeenCalledWith(ticketId);
});
