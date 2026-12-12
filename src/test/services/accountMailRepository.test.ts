import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ execute: mocks.execute }));
import { saveAccountMailMetadata } from "@/server/repositories/accountMailRepository";

it("persists only metadata, even when a forwarded reset message contains a code and link", async () => {
  await saveAccountMailMetadata({
    accountId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    candidateId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    matchMethod: "candidate_email",
    category: "password_reset",
    message: {
      id: "gmail-message-1", threadId: "gmail-thread-1", from: "forwarder@example.com",
      subject: "Reset code 123456", sentAt: "2026-12-10T12:00:00Z",
      bodyText: "---------- Forwarded message ---------\nFrom: Accounts <accounts@employer.example>\nTo: Candidate <candidate@example.com>\n\nCode 123456. https://employer.example/reset?token=private",
    } as never,
  });
  const [sql, values] = mocks.execute.mock.calls[0];
  expect(sql).not.toContain("body_text");
  expect(sql).not.toContain("subject");
  expect(values[4]).toBe("accounts@employer.example");
  expect(JSON.stringify(values)).not.toContain("123456");
  expect(JSON.stringify(values)).not.toContain("token=private");
});
