import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ sync: vi.fn() }));
vi.mock("@/server/services/gmailSyncService", () => ({ runGmailSync: mocks.sync }));
import { POST } from "@/app/api/webhooks/gmail/route";

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("GMAIL_PUSH_TOKEN", "test-push-token"); });
afterEach(() => vi.unstubAllEnvs());
const request = (token = "test-push-token") => new NextRequest(`https://talentos.test/api/webhooks/gmail?token=${token}`, { method: "POST" });

it("rejects an unauthenticated push", async () => {
  expect((await POST(request("wrong"))).status).toBe(401);
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("asks Pub/Sub to retry a push while a mailbox sync is busy or failed", async () => {
  for (const account of [{ busy: true }, { error: "Temporary provider error", retryable: true }, { moreToSync: true }]) {
    mocks.sync.mockResolvedValueOnce({ accounts: [account], followUpsEnqueued: 0 });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
  }
});

it("acknowledges a completed push", async () => {
  mocks.sync.mockResolvedValue({ accounts: [{ fetched: 1 }], followUpsEnqueued: 0 });
  expect((await POST(request())).status).toBe(200);
});

it("acknowledges a revoked OAuth grant without retrying forever", async () => {
  mocks.sync.mockResolvedValue({ accounts: [{ error: "Reauthorization needed", retryable: false }], followUpsEnqueued: 0 });
  expect((await POST(request())).status).toBe(200);
});
