import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/neon", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({
  listActiveCandidateGmailAccounts: vi.fn(),
  listActiveSharedGmailAccount: vi.fn(),
  getDecryptedGmailAccount: vi.fn(),
  saveEncryptedGmailTokens: vi.fn(),
  markGmailAccountError: vi.fn(),
  recordGmailAccountSyncIssue: vi.fn(),
  updateGmailHistoryId: vi.fn(),
  updateGmailBackfillState: vi.fn(),
  saveGmailWatch: vi.fn(),
}));

vi.mock("@/lib/integrations/gmailApi", () => ({
  refreshGmailAccessToken: vi.fn(),
  listMessageIds: vi.fn(),
  listHistory: vi.fn(),
  getMessage: vi.fn(),
  getProfile: vi.fn(),
  modifyMessage: vi.fn(),
  ensureUserLabel: vi.fn(),
  watchGmailMailbox: vi.fn(),
}));

vi.mock("@/server/services/candidateEmailMatcher", () => ({ matchCandidateForMessage: vi.fn() }));
vi.mock("@/server/repositories/accountMailRepository", () => ({
  saveAccountMailMetadata: vi.fn(), getAccountMailBackfill: vi.fn(), saveAccountMailBackfill: vi.fn(),
}));
vi.mock("@/lib/ai/emailTriage", () => ({ triageEmail: vi.fn(), INTERVIEW_EXTRACTION_CONFIDENCE: 0.8 }));
vi.mock("@/lib/ai/emailInterviewExtraction", () => ({ extractInterviewDetails: vi.fn() }));
vi.mock("@/lib/integrations/gmailSuppression", () => ({
  classifyGmailMessage: vi.fn(() => ({ suppress: true, storeButHide: false })),
  isPersonalTransactionalSender: vi.fn(() => false),
}));
vi.mock("@/server/services/applicationStatusService", () => ({
  changeApplicationStatus: vi.fn(),
  emailStageTarget: vi.fn(),
}));
vi.mock("@/server/services/emailApprovalPolicy", () => ({
  loadEmailTriagePolicy: vi.fn(),
  decideStatusWrite: vi.fn(),
}));

import { execute, query, queryOne } from "@/server/db/neon";
import {
  getDecryptedGmailAccount,
  listActiveSharedGmailAccount,
  markGmailAccountError,
  recordGmailAccountSyncIssue,
  saveEncryptedGmailTokens,
  updateGmailBackfillState,
  updateGmailHistoryId,
} from "@/server/repositories/gmailIntegrationRepository";
import {
  getMessage,
  getProfile,
  listHistory,
  listMessageIds,
  refreshGmailAccessToken,
} from "@/lib/integrations/gmailApi";
import { runGmailSync } from "@/server/services/gmailSyncService";
import { classifyGmailMessage } from "@/lib/integrations/gmailSuppression";
import { matchCandidateForMessage } from "@/server/services/candidateEmailMatcher";
import { getAccountMailBackfill, saveAccountMailBackfill, saveAccountMailMetadata } from "@/server/repositories/accountMailRepository";

const accountRow = {
  id: "shared-gmail-1",
  candidate_id: null,
  email: "mail.skarion@gmail.com",
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  access_token: "cached-access-token",
  refresh_token: "stored-refresh-token",
  token_expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
  status: "active" as const,
  gmail_history_id: null,
  gmail_backfill_page_token: null,
  gmail_backfill_complete: false,
};

describe("runGmailSync failure handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(accountRow);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(accountRow);
    vi.mocked(queryOne).mockResolvedValue({ id: accountRow.id } as never);
    vi.mocked(query).mockResolvedValue([] as never);
    vi.mocked(execute).mockResolvedValue({ rowCount: 1 } as never);
    vi.mocked(listMessageIds).mockResolvedValue({ messages: [] });
    vi.mocked(getProfile).mockResolvedValue({ emailAddress: accountRow.email, historyId: "history-2" });
    vi.mocked(refreshGmailAccessToken).mockResolvedValue({ access_token: "fresh-access-token", expires_in: 3600 });
  });

  it("keeps the connection active and retryable after a transient Gmail provider failure", async () => {
    vi.mocked(listMessageIds).mockRejectedValueOnce(new Error("Gmail messages.list failed (429): rate limit"));

    const result = await runGmailSync();

    expect(result.accounts[0]?.error).toMatch(/retry automatically/i);
    expect(recordGmailAccountSyncIssue).toHaveBeenCalledWith(accountRow.id, "provider_retry_pending");
    expect(markGmailAccountError).not.toHaveBeenCalled();
  });

  it("expires a rejected access token and leaves the account active for automatic refresh", async () => {
    vi.mocked(listMessageIds).mockResolvedValueOnce({ messages: [{ id: "message-1", threadId: "thread-1" }] });
    vi.mocked(getMessage).mockRejectedValueOnce(new Error("Gmail API failed (401): Unauthorized"));

    const result = await runGmailSync();

    expect(result.accounts[0]?.error).toMatch(/refreshed automatically/i);
    expect(recordGmailAccountSyncIssue).toHaveBeenCalledWith(accountRow.id, "access_token_refresh_pending");
    expect(markGmailAccountError).not.toHaveBeenCalled();
    expect(updateGmailBackfillState).not.toHaveBeenCalled();
  });

  it("marks only a genuinely invalid refresh grant as requiring reconnection", async () => {
    const expiredAccount = { ...accountRow, token_expires_at: null };
    vi.mocked(getDecryptedGmailAccount).mockResolvedValueOnce(expiredAccount);
    vi.mocked(refreshGmailAccessToken).mockRejectedValueOnce(new Error("invalid_grant"));

    const result = await runGmailSync();

    expect(result.accounts[0]?.error).toMatch(/authorization expired or was revoked/i);
    expect(markGmailAccountError).toHaveBeenCalledWith(accountRow.id, "reauth_required:invalid_grant");
    expect(recordGmailAccountSyncIssue).not.toHaveBeenCalled();
  });

  it("continues syncing on the next run using the refreshed access token", async () => {
    const expiredAccount = { ...accountRow, token_expires_at: null };
    vi.mocked(getDecryptedGmailAccount)
      .mockResolvedValueOnce(accountRow)
      .mockResolvedValueOnce(expiredAccount);
    vi.mocked(listMessageIds)
      .mockResolvedValueOnce({ messages: [{ id: "message-1", threadId: "thread-1" }] })
      .mockResolvedValueOnce({ messages: [] });
    vi.mocked(getMessage).mockRejectedValueOnce(new Error("Gmail API failed (401): Unauthorized"));

    const rejectedTokenRun = await runGmailSync();
    const automaticRetryRun = await runGmailSync();

    expect(rejectedTokenRun.accounts[0]?.error).toMatch(/refreshed automatically/i);
    expect(automaticRetryRun.accounts[0]?.error).toBeUndefined();
    expect(recordGmailAccountSyncIssue).toHaveBeenNthCalledWith(1, accountRow.id, "access_token_refresh_pending");
    expect(refreshGmailAccessToken).toHaveBeenCalledWith(accountRow.refresh_token);
    expect(saveEncryptedGmailTokens).toHaveBeenCalledWith(expect.objectContaining({
      id: accountRow.id,
      accessToken: "fresh-access-token",
    }));
    expect(updateGmailHistoryId).toHaveBeenCalledWith(accountRow.id, "history-2");
  });

  it("commits a history cursor only after the returned messages are handled", async () => {
    const historyAccount = { ...accountRow, gmail_history_id: "history-1", gmail_backfill_complete: true };
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(listHistory).mockResolvedValue({ historyId: "history-2", history: [
      { messagesAdded: [{ message: { id: "message-1", threadId: "thread-1" } }] },
    ] });
    vi.mocked(getMessage).mockResolvedValue({ id: "message-1", threadId: "thread-1" } as never);

    await runGmailSync();

    expect(updateGmailHistoryId).toHaveBeenCalledWith(accountRow.id, "history-2");
    expect(vi.mocked(updateGmailHistoryId).mock.invocationCallOrder[0])
      .toBeGreaterThan(vi.mocked(getMessage).mock.invocationCallOrder[0]);
    expect(getProfile).not.toHaveBeenCalled();
  });

  it("leaves the history cursor unchanged after a transient message fetch failure", async () => {
    const historyAccount = { ...accountRow, gmail_history_id: "history-1", gmail_backfill_complete: true };
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(listHistory).mockResolvedValue({ historyId: "history-2", history: [
      { messagesAdded: [{ message: { id: "message-1", threadId: "thread-1" } }] },
    ] });
    vi.mocked(getMessage).mockRejectedValue(Object.assign(new Error("Gmail API failed (429): rate limited"), { status: 429 }));

    const result = await runGmailSync();

    expect(result.accounts[0]?.error).toMatch(/retry automatically/i);
    expect(updateGmailHistoryId).not.toHaveBeenCalled();
  });

  it("works through a long history in batches and saves its place after each one", async () => {
    const historyAccount = { ...accountRow, gmail_history_id: "1", gmail_backfill_complete: true };
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(historyAccount);
    const history = Array.from({ length: 50 }, (_, i) => ({ id: String(i + 2),
      messagesAdded: [{ message: { id: `message-${i + 2}`, threadId: "thread-1" } }] }));
    let cursor = "1";
    vi.mocked(getDecryptedGmailAccount).mockImplementation(async () => ({ ...historyAccount, gmail_history_id: cursor }));
    vi.mocked(updateGmailHistoryId).mockImplementation(async (_id, next) => { cursor = next; });
    vi.mocked(listHistory).mockImplementation(async (_token, start) => ({ historyId: "900",
      history: history.filter(record => Number(record.id) > Number(start)) }));
    vi.mocked(getMessage).mockImplementation(async (_token, id) => ({ id, threadId: "thread-1" }) as never);

    const first = await runGmailSync({ backfillAccountMail: true });
    expect(first.accounts[0]).toMatchObject({ moreToSync: true });
    expect(getMessage).toHaveBeenCalledTimes(30);
    expect(cursor).toBe("31");
    expect(getAccountMailBackfill).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("make_interval"), [accountRow.id, 30]);

    const second = await runGmailSync();
    expect(second.accounts[0]?.moreToSync).toBeUndefined();
    expect(cursor).toBe("900");
    expect(new Set(vi.mocked(getMessage).mock.calls.map(call => call[1])).size).toBe(50);
    expect(getMessage).toHaveBeenCalledTimes(50);
  });

  it("moves the sync point to now without reading the backlog, and reports the gap", async () => {
    const historyAccount = { ...accountRow, gmail_history_id: "1", gmail_backfill_complete: true };
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(historyAccount);
    vi.mocked(queryOne).mockResolvedValue({ id: accountRow.id, last_synced_at: "2026-12-12T22:46:00Z" } as never);

    const result = await runGmailSync({ startFromNow: true });

    expect(updateGmailHistoryId).toHaveBeenCalledWith(accountRow.id, "history-2");
    expect(listHistory).not.toHaveBeenCalled();
    expect(getMessage).not.toHaveBeenCalled();
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0]?.skipped?.from).toBe("2026-12-12T22:46:00.000Z");
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("sync_locked_until = NULL"), [accountRow.id]);
  });

  it("rests after Google refuses for quota so push retries cannot keep it exhausted", async () => {
    vi.mocked(listMessageIds).mockRejectedValueOnce(new Error("Gmail API failed (403): Quota exceeded for quota metric"));

    const result = await runGmailSync();

    expect(result.accounts[0]?.retryable).toBe(true);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("make_interval"), [accountRow.id, 65]);
    expect(execute).not.toHaveBeenCalledWith(expect.stringContaining("sync_locked_until = NULL"), expect.anything());
  });

  it("indexes a matched reset email in the separate account-mail category", async () => {
    vi.mocked(listMessageIds).mockResolvedValue({ messages: [{ id: "reset-1", threadId: "thread-1" }] });
    vi.mocked(getMessage).mockResolvedValue({ id: "reset-1", threadId: "thread-1", direction: "inbound",
      from: "accounts@employer.example", to: ["candidate@example.com"], subject: "Reset your password",
      bodyText: "Use code 123456", sentAt: "2026-12-10T12:00:00Z" } as never);
    vi.mocked(classifyGmailMessage).mockReturnValue({ suppress: true, storeButHide: false,
      reason: "non_actionable_account", senderClass: "no_reply", forceNeedsReplyFalse: true, rule: "account:verification_or_housekeeping" });
    vi.mocked(matchCandidateForMessage).mockResolvedValue({ candidateId: "candidate-1", method: "candidate_email" });

    const result = await runGmailSync();

    expect(result.accounts[0]?.accountMail).toBe(1);
    expect(saveAccountMailMetadata).toHaveBeenCalledWith(expect.objectContaining({
      accountId: accountRow.id, candidateId: "candidate-1", category: "password_reset",
    }));
  });

  it("automatically backfills recent account mail in bounded scheduled batches", async () => {
    vi.mocked(getAccountMailBackfill).mockResolvedValue(null);
    vi.mocked(listMessageIds)
      .mockResolvedValueOnce({ messages: [] })
      .mockResolvedValueOnce({ messages: [{ id: "verify-1", threadId: "thread-2" }], nextPageToken: "next-page" });
    vi.mocked(getMessage).mockResolvedValue({ id: "verify-1", threadId: "thread-2", direction: "inbound",
      from: "accounts@employer.example", to: ["candidate@example.com"], subject: "Verify your email",
      bodyText: "Use code 654321", sentAt: "2026-12-10T12:00:00Z" } as never);
    vi.mocked(matchCandidateForMessage).mockResolvedValue({ candidateId: "candidate-1", method: "candidate_email" });

    const result = await runGmailSync({ backfillAccountMail: true });

    expect(result.accounts[0]?.accountMail).toBe(1);
    expect(listMessageIds).toHaveBeenNthCalledWith(2, expect.any(String),
      "newer_than:30d in:anywhere -in:spam -in:trash", undefined, 30);
    expect(saveAccountMailBackfill).toHaveBeenCalledWith(accountRow.id, "next-page");
  });
});
