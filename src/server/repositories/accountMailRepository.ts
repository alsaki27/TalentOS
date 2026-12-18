import { execute, queryOne } from "@/server/db/neon";
import { extractEmailAddress, parseForwardedHeaders } from "@/lib/integrations/forwardedMessageParser";
import type { GmailMessage } from "@/lib/integrations/gmailApi";
import type { AccountMailCategory } from "@/lib/integrations/accountMail";
import type { CandidateMatchMethod } from "@/server/services/candidateEmailMatcher";

export async function saveAccountMailMetadata(input: {
  message: GmailMessage;
  accountId: string;
  candidateId: string | null;
  matchMethod: CandidateMatchMethod | null;
  category: AccountMailCategory;
}) {
  const { message, accountId, candidateId, matchMethod, category } = input;
  await execute(
    `INSERT INTO candidate_account_mail_events
       (candidate_id,integration_account_id,gmail_message_id,gmail_thread_id,
        sender_email,category,candidate_match_method,sent_at)
     VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::timestamptz)
     ON CONFLICT (integration_account_id,gmail_message_id) DO UPDATE SET
       candidate_id=COALESCE(candidate_account_mail_events.candidate_id,EXCLUDED.candidate_id),
       candidate_match_method=COALESCE(candidate_account_mail_events.candidate_match_method,EXCLUDED.candidate_match_method)`,
    [candidateId, accountId, message.id, message.threadId, extractEmailAddress(parseForwardedHeaders(message.bodyText)?.from || message.from),
      category, matchMethod, message.sentAt],
  );
}

export async function getAccountMailBackfill(accountId: string) {
  return queryOne<{ next_page_token: string | null; completed_at: string | null }>(
    `SELECT next_page_token,completed_at FROM candidate_account_mail_backfills WHERE integration_account_id=$1::uuid`,
    [accountId],
  );
}

export async function saveAccountMailBackfill(accountId: string, nextPageToken: string | null) {
  await execute(
    `INSERT INTO candidate_account_mail_backfills (integration_account_id,next_page_token,completed_at)
     VALUES ($1::uuid,$2,CASE WHEN $2::text IS NULL THEN now() ELSE NULL END)
     ON CONFLICT (integration_account_id) DO UPDATE SET
       next_page_token=EXCLUDED.next_page_token,completed_at=EXCLUDED.completed_at,updated_at=now()`,
    [accountId, nextPageToken],
  );
}
