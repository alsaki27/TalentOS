import { afterEach, expect, it, vi } from "vitest";
import { listRecoveryMailboxChoices } from "@/server/services/employerAccountRecoveryMailboxChoices";

const query = vi.hoisted(() => vi.fn());
const configured = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => ({ query }));
vi.mock("@/server/runtimeConfig", () => ({ configuredSharedGmailEmail: configured }));

afterEach(() => vi.resetAllMocks());

it("returns only bounded mailbox IDs and addresses for the ticket candidate or configured shared mailbox", async () => {
  configured.mockReturnValue("shared@example.test");
  query.mockResolvedValue([
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "candidate@example.test", access_token: "secret" },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "shared@example.test" },
    { id: "invalid", email: "bad@example.test" },
  ]);
  expect(await listRecoveryMailboxChoices("cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ["candidate@example.test", "shared@example.test"])).toEqual([
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "candidate@example.test" },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "shared@example.test" },
  ]);
  const [sql, params] = query.mock.calls[0];
  expect(params).toEqual(["cccccccc-cccc-4ccc-8ccc-cccccccccccc", "shared@example.test",
    ["candidate@example.test", "shared@example.test"]]);
  expect(sql).toContain("ia.candidate_id=c.id");
  expect(sql).toContain("ia.owner_type='shared_application_mailbox'");
  expect(sql).toContain("NOT c.email_sync_paused");
  expect(sql).toContain("LIMIT 8");
  expect(sql).toContain("lower(ia.email)=ANY($3::text[])");
  expect(sql).not.toContain("access_token");
});

it("does not substitute an arbitrary shared account when configuration is missing", async () => {
  configured.mockImplementation(() => { throw new Error("missing configuration"); });
  query.mockResolvedValue([]);
  expect(await listRecoveryMailboxChoices("cccccccc-cccc-4ccc-8ccc-cccccccccccc", ["candidate@example.test"])).toEqual([]);
  expect(query.mock.calls[0][1][1]).toBe("");
});

it("does not enumerate accounts without an eligible observed login address", async () => {
  expect(await listRecoveryMailboxChoices("cccccccc-cccc-4ccc-8ccc-cccccccccccc", [])).toEqual([]);
  expect(query).not.toHaveBeenCalled();
});
