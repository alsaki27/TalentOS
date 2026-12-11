import { afterEach, expect, it, vi } from "vitest";
import { readEmployerAccountTicketReviewContext } from "@/server/services/employerAccountTicketReviewService";

const queryOne = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const choices = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => ({ queryOne, query }));
vi.mock("@/server/services/employerAccountRecoveryMailboxChoices", () => ({ listRecoveryMailboxChoices: choices }));

afterEach(() => vi.resetAllMocks());

it("lists mailboxes only for identity-matched submitted observations on the ticket portal", async () => {
  const candidateId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  queryOne.mockResolvedValue({ candidate_id: candidateId, job_url: "https://jobs.ashbyhq.com/acme/role" });
  query.mockResolvedValueOnce([
    { id: "1", event_type: "reset_submitted", login_email: "one@example.test", identity_matched: true },
    { id: "2", event_type: "signup_submitted", login_email: "two@example.test", identity_matched: true },
    { id: "3", event_type: "reset_page", login_email: "three@example.test", identity_matched: true },
    { id: "4", event_type: "reset_submitted", login_email: "unapproved@example.test", identity_matched: false },
  ]).mockResolvedValueOnce([]);
  choices.mockResolvedValue([{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "one@example.test" }]);
  const result = await readEmployerAccountTicketReviewContext("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  expect(choices).toHaveBeenCalledWith(candidateId, ["one@example.test", "two@example.test"]);
  expect(result.mailboxes).toEqual([{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "one@example.test" }]);
});
