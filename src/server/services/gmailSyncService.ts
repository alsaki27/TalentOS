// src/server/services/gmailSyncService.ts
// Orchestrates: refresh token -> pull new Gmail messages (incremental history,
// falling back to a bounded backfill) -> store raw -> AI-triage untriaged rows ->
// auto-update application status for high-confidence matches -> create manager
// action items -> track unreplied threads -> enqueue follow-up sequence entries
// via the existing email_sequences engine. Entry point is /api/cron/gmail-sync.

import { query, queryOne, execute, sql } from "@/server/db/neon";
import { emitTicketEvent, isCandidateQuestionThreadStoreAvailable, isTicketEventRecordingAvailable, type TicketEventInput } from "./aiApplyAgents/ticketEvents";
import { isBoundCandidateReply, isVerifiedConfirmation } from "./aiApplyAgents/eventSourceContracts";
import {
  // Retained fully intact for the per-candidate mailbox model (not deleted -
  // see the SHARED MAILBOX MODE comment in runGmailSync/registerGmailWatches
  // below), but no longer called from the sync loop now that every
  // candidate's mail arrives via the one shared, forwarded-to mailbox.
  listActiveCandidateGmailAccounts,
  listActiveSharedGmailAccount,
  getDecryptedGmailAccount,
  saveEncryptedGmailTokens,
  markGmailAccountError,
  recordGmailAccountSyncIssue,
  updateGmailHistoryId,
  updateGmailBackfillState,
  saveGmailWatch,
  type GmailAccountRow,
} from "@/server/repositories/gmailIntegrationRepository";
import { refreshGmailAccessToken, listMessageIds, listHistory, getMessage, getGmailCalendarParts, getProfile, modifyMessage, ensureUserLabel, watchGmailMailbox, type GmailMessage } from "@/lib/integrations/gmailApi";
import { matchCandidateForMessage, type CandidateMatchMethod } from "@/server/services/candidateEmailMatcher";
import { triageEmail, INTERVIEW_EXTRACTION_CONFIDENCE, type TriageCandidateContext } from "@/lib/ai/emailTriage";
import { extractInterviewDetails } from "@/lib/ai/emailInterviewExtraction";
import { getInterviewBookingIdentity, getSingleInterviewCalendarInvite } from "@/lib/integrations/interviewCalendarInvite";
import { syncInterviewEmail } from "@/server/services/interviewCalendarSync";
import { classifyGmailMessage, isPersonalTransactionalSender } from "@/lib/integrations/gmailSuppression";
import { parseForwardedHeaders } from "@/lib/integrations/forwardedMessageParser";
import { classifyAccountMail } from "@/lib/integrations/accountMail";
import { getAccountMailBackfill, saveAccountMailBackfill, saveAccountMailMetadata } from "@/server/repositories/accountMailRepository";
import { changeApplicationStatus, emailStageTarget } from "@/server/services/applicationStatusService";
import { loadEmailTriagePolicy, decideStatusWrite, type EmailTriagePolicy } from "@/server/services/emailApprovalPolicy";
import { classifyGmailSyncFailure } from "@/server/services/gmailSyncFailure";

const UNREPLIED_FOLLOWUP_HOURS = 72;
const BACKFILL_PAGES_PER_RUN = Math.max(1, Number(process.env.GMAIL_BACKFILL_PAGES_PER_RUN || 8));
// Google allows one mailbox 6,000 quota units a minute, and reading one full
// message costs 60. A run that needs more than that fails every time, so each run takes
// one small batch, saves its place, and rests before the next one. That uses
// about 3,600 units a minute while catching up and leaves room for the employer account email lookup, which shares the allowance.
const SYNC_BATCH_MESSAGES = 30;
const CATCH_UP_PAUSE_SECONDS = 30;
const QUOTA_PAUSE_SECONDS = 65;
const BACKFILL_MESSAGES_PER_RUN = Math.max(1, Number(process.env.GMAIL_BACKFILL_MESSAGES_PER_RUN || SYNC_BATCH_MESSAGES));
const MESSAGE_FETCH_CONCURRENCY = Math.max(1, Number(process.env.GMAIL_MESSAGE_FETCH_CONCURRENCY || 8));
const SYNC_TIME_BUDGET_MS = Math.max(5_000, Number(process.env.GMAIL_SYNC_TIME_BUDGET_MS || 25_000));
const TRIAGE_MESSAGES_PER_RUN = Math.max(0, Number(process.env.GMAIL_TRIAGE_MESSAGES_PER_RUN || 40));
// Historical mailbox import starts at June 1, 2026. Mahi is intentionally
// bounded to the same date so his newly connected mailbox cannot pull older
// personal mail. Keep this explicit until per-candidate privacy settings exist.
const DEFAULT_BACKFILL_AFTER = "2026/06/01";
const MAHI_EMAIL = "muhtadymahi@gmail.com";

function backfillQuery(account: Pick<GmailAccountRow, "email">): string {
  const normalized = (account.email || "").trim().toLowerCase();
  const after = normalized === MAHI_EMAIL ? DEFAULT_BACKFILL_AFTER : DEFAULT_BACKFILL_AFTER;
  return `after:${after} in:anywhere -in:spam -in:trash`;
}

interface SyncOutcome {
  accountId: string;
  // Null for the shared mailbox (owner_type='shared_application_mailbox'),
  // which has no single owning candidate.
  candidateId: string | null;
  fetched: number;
  triaged: number;
  suppressed: number;
  accountMail?: number;
  /** Messages rejected before insertion because no unique candidate identity
   * was available in the shared mailbox. */
  unmatched?: number;
  /** True when another sync request currently owns the account lease. */
  busy?: boolean;
  /** True when this run saved its place but older mail is still waiting. */
  moreToSync?: boolean;
  /** Set when the sync point was moved to now: mail between these times was not read. */
  skipped?: { from: string | null; to: string };
  error?: string;
  retryable?: boolean;
}

// Exported for the "Unassigned" manual-assign route (new
// src/app/api/inbox/unassigned/route.ts), which needs the shared mailbox's
// live access token to best-effort trigger triage immediately after a
// staff member manually resolves a candidate match, instead of waiting for
// the next scheduled sync's backlog sweep to pick it up.
export async function ensureFreshAccessToken(account: NonNullable<Awaited<ReturnType<typeof getDecryptedGmailAccount>>>) {
  const expiresAt = account.token_expires_at ? new Date(account.token_expires_at).getTime() : 0;
  const needsRefresh = !expiresAt || expiresAt < Date.now() + 60_000;
  if (!needsRefresh) return account.access_token;

  if (!account.refresh_token) {
    throw new Error("no_refresh_token");
  }
  const refreshed = await refreshGmailAccessToken(account.refresh_token);
  const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();
  await saveEncryptedGmailTokens({ id: account.id, accessToken: refreshed.access_token, tokenExpiresAt: newExpiresAt });
  return refreshed.access_token;
}

type MessageFetchResult = {
  ids: string[];
  nextBackfillPageToken: string | null;
  backfillComplete: boolean;
  fromHistory: boolean;
  historyId: string | null;
  /** History continues past this batch; historyId is the last record in it. */
  moreHistory?: boolean;
};

async function fetchNewMessageIds(accessToken: string, account: GmailAccountRow): Promise<MessageFetchResult> {
  // A completed backfill with no history cursor is the deliberate "start
  // fresh" state used after an administrative inbox purge. Establish a new
  // cursor from Gmail's profile below without replaying every old message.
  if (!account.gmail_history_id && account.gmail_backfill_complete) {
    return { ids: [], nextBackfillPageToken: null, backfillComplete: true, fromHistory: false, historyId: null };
  }
  if (account.gmail_history_id) {
    try {
      const ids = new Set<string>();
      let pageToken: string | undefined;
      let latestHistoryId = account.gmail_history_id;
      do {
        const page = await listHistory(accessToken, account.gmail_history_id, pageToken);
        for (const h of page.history ?? []) {
          for (const m of h.messagesAdded ?? []) ids.add(m.message.id);
          // Records arrive oldest first and each id is a valid cursor, so a
          // long backlog can be committed one batch at a time.
          if (ids.size >= SYNC_BATCH_MESSAGES && h.id) {
            const moreHistory = Boolean(page.nextPageToken) || h !== page.history![page.history!.length - 1];
            return { ids: Array.from(ids), nextBackfillPageToken: null, backfillComplete: true, fromHistory: true,
              historyId: moreHistory ? h.id : page.historyId || h.id, moreHistory };
          }
        }
        latestHistoryId = page.historyId || latestHistoryId;
        pageToken = page.nextPageToken;
      } while (pageToken);
      return { ids: Array.from(ids), nextBackfillPageToken: null, backfillComplete: true, fromHistory: true, historyId: latestHistoryId };
    } catch (error) {
      // Only an expired cursor requires a bounded backfill. Provider failures
      // leave the committed cursor in place for a later retry.
      if (!/Gmail history\.list failed \(404\)/.test(String(error))) throw error;
    }
  }

  // Initial import is bounded to the configured historical window. Spam/trash
  // are excluded, while gmailSuppressionReason still prevents personal and
  // promotional messages from being stored or sent to AI triage.
  const page = await listMessageIds(
    accessToken,
    backfillQuery(account),
    account.gmail_backfill_page_token ?? undefined,
    SYNC_BATCH_MESSAGES,
  );
  return {
    ids: Array.from(new Set((page.messages ?? []).map((message) => message.id))),
    nextBackfillPageToken: page.nextPageToken ?? null,
    backfillComplete: !page.nextPageToken,
    fromHistory: false,
    historyId: null,
  };
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

// Durable, table-based claim (not pg_try_advisory_lock - this app's Neon
// access is HTTP-based, one stateless request per query(), so a session-scoped
// advisory lock releases itself before the caller can use it; confirmed this
// made concurrent-run protection a no-op). 5 minutes comfortably covers a
// single account's SYNC_TIME_BUDGET_MS-bounded run with headroom, so a run
// that dies mid-flight (matching the "orphaned claim" pattern already seen
// in the AI workflow pipeline) self-clears instead of wedging the account.
const ACCOUNT_LOCK_DURATION_MS = 5 * 60_000;

async function tryAccountLock(accountId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `UPDATE integration_accounts
     SET sync_locked_until = NOW() + make_interval(secs => $2)
     WHERE id = $1 AND (sync_locked_until IS NULL OR sync_locked_until < NOW())
     RETURNING id`,
    [accountId, ACCOUNT_LOCK_DURATION_MS / 1000],
  );
  return Boolean(row);
}

// A pause keeps the lease a little longer after the work ends. Push
// notifications that arrive meanwhile see a busy account and do not call Gmail.
async function releaseAccountLock(accountId: string, pauseSeconds = 0) {
  if (pauseSeconds > 0) {
    await execute("UPDATE integration_accounts SET sync_locked_until = NOW() + make_interval(secs => $2) WHERE id = $1",
      [accountId, pauseSeconds]);
    return;
  }
  await execute("UPDATE integration_accounts SET sync_locked_until = NULL WHERE id = $1", [accountId]);
}

async function getCandidateApplicationContext(candidateId: string): Promise<TriageCandidateContext[]> {
  const rows = await query<{ id: string; title: string; company: string; status: string }>(
    `SELECT a.id, j.title, j.company, a.status
     FROM applications a JOIN jobs j ON a.job_id = j.id
     WHERE a.candidate_id = $1 AND a.status NOT IN ('rejected', 'withdrawn')
     ORDER BY a.applied_at DESC LIMIT 30`,
    [candidateId]
  );
  return rows.map((r) => ({ applicationId: r.id, jobTitle: r.title, company: r.company, status: r.status }));
}

async function storeRawMessage(
  candidateId: string | null,
  integrationAccountId: string,
  msg: GmailMessage,
  matchMethod: CandidateMatchMethod | null = null,
) {
  // The shared-mailbox contract is candidate-owned rows only. Keep this guard
  // at the persistence boundary as a second line of defence in case a future
  // caller bypasses the matcher in runGmailSync().
  if (!candidateId) return null;
  const existing = await queryOne<{ id: string }>(
    "SELECT id FROM email_communications WHERE gmail_message_id = $1",
    [msg.id]
  );
  if (existing) return null;

  const row = await queryOne<{ id: string }>(
    `INSERT INTO email_communications
       (candidate_id, integration_account_id, gmail_message_id, gmail_thread_id, direction,
        from_email, to_emails, subject, snippet, body_text, body_html, sent_at,
        gmail_label_ids, gmail_is_unread, gmail_is_important, attachment_metadata, candidate_match_method)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     ON CONFLICT (gmail_message_id) DO NOTHING
     RETURNING id`,
    [candidateId, integrationAccountId, msg.id, msg.threadId, msg.direction, msg.from, msg.to, msg.subject, msg.snippet, msg.bodyText, msg.bodyHtml, msg.sentAt, msg.labelIds, msg.labelIds.includes("UNREAD"), msg.labelIds.includes("IMPORTANT"), JSON.stringify(msg.attachments), matchMethod]
  );

  // gmail_contact_profiles.candidate_id is NOT NULL. Shared-mailbox sync now
  // guarantees candidateId before calling this function, so this enrichment
  // path only runs for a message with a proven candidate owner.
  if (row && candidateId && msg.from) {
    const contactEmail = msg.from.match(/<([^>]+)>/)?.[1]?.trim().toLowerCase() || msg.from.trim().toLowerCase();
    const contactName = msg.from.match(/^\s*(.*?)\s*<[^>]+>/)?.[1]?.trim() || null;
    try {
      await execute(
        `INSERT INTO gmail_contact_profiles (candidate_id, email, display_name, last_seen_at, inbound_count, outbound_count, last_subject)
         VALUES ($1::uuid, $2::text, $3::text, now(), CASE WHEN $4::text = 'inbound' THEN 1 ELSE 0 END, CASE WHEN $4::text = 'outbound' THEN 1 ELSE 0 END, $5::text)
         ON CONFLICT (candidate_id, email) DO UPDATE SET
           display_name = COALESCE(EXCLUDED.display_name, gmail_contact_profiles.display_name),
           last_seen_at = now(),
           inbound_count = gmail_contact_profiles.inbound_count + EXCLUDED.inbound_count,
           outbound_count = gmail_contact_profiles.outbound_count + EXCLUDED.outbound_count,
           last_subject = EXCLUDED.last_subject`,
        [candidateId, contactEmail, contactName, msg.direction, msg.subject]
      );
    } catch (contactError: any) {
      // Contact enrichment is secondary. Never roll back/abort mailbox import
      // because a legacy contact-profile row or nullable field is malformed.
      console.warn(`[Gmail sync] Contact profile update skipped for ${contactEmail}: ${contactError?.message || contactError}`);
    }
  }

  if (row && (msg.direction === "outbound" || msg.direction === "inbound")) {
    const isCandidateMailboxForward = msg.direction === "inbound"
      ? Boolean((await queryOne<{ matches: boolean }>(
        `SELECT lower(COALESCE(NULLIF(substring($2::text FROM '<([^>]+)>'), ''), btrim($2::text))) = lower(c.email) AS matches
           FROM candidates c WHERE c.id = $1`,
        [candidateId, msg.from],
      ))?.matches)
      : false;

    // The shared mailbox is an observation mailbox. Replies sent from a
    // candidate's own mailbox arrive as forwarded inbound messages, so they
    // resolve requests just like outbound messages in the Gmail thread.
    if (msg.direction === "outbound" || isCandidateMailboxForward) {
      await execute(
        `UPDATE email_communications inbound
            SET needs_reply = false,
                replied_at = public.email_detected_team_reply_at(inbound.id),
                manual_replied_at = NULL,
                response_due_at = NULL,
                workflow_state = 'resolved',
                escalation_level = 0
          WHERE inbound.candidate_id = $1
            AND inbound.direction = 'inbound'
            AND inbound.sent_at >= now() - interval '15 days'
            AND ((inbound.needs_reply = true AND inbound.replied_at IS NULL)
                 OR inbound.manual_replied_at IS NOT NULL)
            AND public.email_detected_team_reply_at(inbound.id) IS NOT NULL
            AND public.email_detected_team_reply_at(inbound.id) <= $2::timestamptz`,
        [candidateId, msg.sentAt],
      );

      await execute(
        `UPDATE action_items ai
            SET status = 'done', resolved_at = COALESCE(ai.resolved_at, now()),
                resolution_kind = CASE WHEN reply.direction = 'inbound' THEN 'forwarded_candidate_reply' ELSE 'outbound_thread_reply' END,
                resolved_by_email_communication_id = reply.id
           FROM email_communications inbound
           JOIN LATERAL (
             SELECT response.id, response.direction
               FROM email_communications response
              WHERE response.candidate_id = inbound.candidate_id
                AND response.sent_at = public.email_detected_team_reply_at(inbound.id)
              ORDER BY response.id LIMIT 1
           ) reply ON true
          WHERE ai.email_communication_id = inbound.id
            AND ai.type = 'needs_reply'
            AND ai.status IN ('open', 'in_progress')
            AND ai.resolution_rule = 'manual_or_thread_reply'
            AND inbound.sent_at >= now() - interval '15 days'
            AND inbound.candidate_id = $1`,
        [candidateId],
      );

      await execute(
        `UPDATE notifications n
            SET type = CASE WHEN n.type IN ('email_reply_waiting', 'email_reply_overdue') THEN 'email_reply_detected' ELSE n.type END,
                title = CASE WHEN n.type = 'important_email' THEN 'Team replied to candidate email'
                             ELSE regexp_replace(n.title, '^Reply (waiting|overdue) · ', 'Team replied · ') END,
                body = CASE WHEN reply.direction = 'inbound'
                            THEN 'A reply from the candidate mailbox was forwarded to TalentOS. The reply reminder is complete.'
                            ELSE 'A later sent email was detected in this Gmail thread. The reply reminder is complete.' END,
                link = '/inbox/reminders?scope=replied&emailId=' || inbound.id::text || '&candidateId=' || inbound.candidate_id::text,
                read_at = COALESCE(n.read_at, now())
           FROM email_communications inbound
           JOIN LATERAL (
             SELECT response.id, response.direction
               FROM email_communications response
              WHERE response.candidate_id = inbound.candidate_id
                AND response.sent_at = public.email_detected_team_reply_at(inbound.id)
              ORDER BY response.id LIMIT 1
           ) reply ON true
          WHERE n.entity_type = 'email_communication'
            AND n.entity_id = inbound.id
            AND n.type IN ('important_email', 'email_reply_waiting', 'email_reply_overdue')
            AND inbound.sent_at >= now() - interval '15 days'
            AND inbound.candidate_id = $1`,
        [candidateId],
      );
    }
  }
  return row?.id ?? null;
}

// Exported for focused triage tests. policyOverride lets tests and retriage
// callers inject the email-triage status policy without reading it from DB.
export async function triageStoredMessage(id: string, accessToken: string, policyOverride?: EmailTriagePolicy) {
  const row = await queryOne<{
    id: string; candidate_id: string | null; subject: string | null; snippet: string | null; body_text: string; from_email: string | null; direction: string; gmail_message_id: string; gmail_thread_id: string; sent_at: string;
  }>(
    "SELECT id, candidate_id, subject, snippet, body_text, from_email, direction, gmail_message_id, gmail_thread_id, sent_at FROM email_communications WHERE id = $1",
    [id]
  );
  if (!row || row.direction !== "inbound") {
    // Outbound messages aren't triaged for status signal — just logged.
    if (row) await execute("UPDATE email_communications SET triaged_at = now() WHERE id = $1", [id]);
    return;
  }
  if (!row.candidate_id) {
    // Still sitting in the Unassigned queue - nothing to match applications
    // against yet, and creating action_items (candidate_id NOT NULL) would
    // be impossible anyway. Leave triaged_at NULL so the next backlog sweep
    // retries it automatically once it has a candidate (manual assignment
    // backfills every message in its thread - see the Unassigned route).
    return;
  }

  // This deterministic event does not depend on the separate AI classifier.
  // Persist it first so a classifier outage cannot mark a bound candidate
  // reply as triaged without ever scheduling its fact parser.
  await emitBoundCandidateReplyEvents(id, row);

  const applications = await getCandidateApplicationContext(row.candidate_id);
  const bodyText = row.body_text || "";
  const subject = (row.subject || "").toLowerCase();
  const verdict = classifyGmailMessage({ from: row.from_email, subject: row.subject, snippet: row.snippet, bodyText });
  const senderAddress = (row.from_email || "").match(/<([^>]+)>/)?.[1]?.toLowerCase() || (row.from_email || "").toLowerCase();
  const senderDomain = senderAddress.split("@")[1] || null;
  const senderRule = await queryOne<{ sender_class: string; creates_tasks: boolean; can_change_stage: boolean }>(
    `SELECT sender_class, creates_tasks, can_change_stage FROM gmail_sender_rules
      WHERE (sender_email IS NOT NULL AND lower(sender_email) = $1::text)
         OR (sender_domain IS NOT NULL AND lower(sender_domain) = $2::text)
      ORDER BY sender_email NULLS LAST LIMIT 1`,
    [senderAddress, senderDomain],
  );
  const taskAllowedByRule = senderRule ? senderRule.creates_tasks : true;
  if (verdict.suppress || verdict.storeButHide) {
    // storeButHide is the reachable case here: it passes runGmailSync's
    // pre-storage suppress gate (classifyGmailMessage(msg).suppress is
    // false) so the row gets stored, then lands here. suppress is a
    // defensive fallback for any future caller of triageStoredMessage that
    // skips that gate. Either way: same zero-AI-cost outcome as a
    // pre-storage drop, but the row remains visible in the inbox
    // since the row still exists — and unlike the old prose-only
    // ai_summary, suppression_reason/suppression_rule are the queryable
    // columns the /inbox UI and hidden-mail count already read.
    await execute(
      `UPDATE email_communications SET
         ai_relevant = false, ai_category = 'other', ai_confidence = 1, ai_summary = $1,
         needs_reply = false, suppression_reason = $2::text, suppression_rule = $3::text, triaged_at = now()
       WHERE id = $4::uuid`,
      [`Filtered by ${verdict.rule}.`, verdict.reason, verdict.rule, id]
    );
    return;
  }
  let triage;
  try {
    triage = await triageEmail({ subject: row.subject, bodyText, fromEmail: row.from_email, applications });
  } catch (err: any) {
    await execute("UPDATE email_communications SET triaged_at = now() WHERE id = $1", [id]);
    return;
  }

  const applicationConfirmationSignal = /(application (was )?(received|submitted)|thank you for applying|we received your application|application confirmation|successfully applied)/i.test(subject + "\n" + bodyText);
  if (applicationConfirmationSignal && !["interview_invite", "scheduling", "offer", "recruiter_reply"].includes(triage.category)) {
    triage.relevant = true;
    triage.category = "application_confirmation";
    triage.summary = triage.matchedApplicationId
      ? (triage.needsReply ? "Application confirmation detected; sender requests a reply." : "Application confirmation detected; no reply requested.")
      : (triage.needsReply ? "Application confirmation requests a reply, but no matching TalentOS application was found." : "Application confirmation detected, but no matching TalentOS application was found.");
    triage.confidence = Math.max(triage.confidence, 0.9);
  }

  // A sender that structurally cannot receive a reply (no-reply address,
  // job-board alert) can never need one, regardless of what the AI
  // inferred from the message content - this is a logical invariant, not a
  // heuristic, applied on top of the model's own needsReply judgment.
  const needsReply = triage.needsReply && !verdict.forceNeedsReplyFalse;

  // Gmail history/backfill can store a later sent message before an older
  // inbound message reaches AI triage. Reconcile in chronological order so a
  // reply is detected even when ingestion order differs from sent order.
  let repliedAt: string | null = null;
  if (needsReply) {
    const detectedReply = await queryOne<{ sent_at: string | null }>(
      `SELECT public.email_detected_team_reply_at($1::uuid) AS sent_at`, [row.id],
    );
    repliedAt = detectedReply?.sent_at || null;
  }
  const stillNeedsReply = needsReply && !repliedAt;

  const ticketEvents: TicketEventInput[] = [];
  // Receipts are evidence-only. Bind the classification to an application for
  // this candidate before queueing the matcher; no stage or status is changed.
  if (triage.relevant && triage.category === "application_confirmation" && triage.confidence >= 0.9 && triage.matchedApplicationId &&
      await isTicketEventRecordingAvailable()) {
    const matched = await queryOne<{ id: string }>(
      // Only applications already handed to AI Apply (which happens at Ready for AE
      // Application) are in scope; the rest of the inbox workflow is untouched.
      `SELECT a.id::text AS id FROM applications a WHERE a.id=$1::uuid AND a.candidate_id=$2::uuid
         AND EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.id
           AND to_jsonb(q)->>'queue_lane'='ai_apply') LIMIT 1`,
      [triage.matchedApplicationId, row.candidate_id]);
    if (matched && isVerifiedConfirmation({ category: triage.category, confidence: triage.confidence,
      matchedApplicationId: triage.matchedApplicationId, sameCandidateApplication: Boolean(matched) })) {
      ticketEvents.push({
        applicationId: matched.id, candidateId: row.candidate_id!, requestId: id,
        stage: "email_triage", eventType: "email_triaged", actorType: "system",
        idempotencyKey: `email_triaged:${id}:${matched.id}`,
        payload: { classification: "application_confirmation", confidence: triage.confidence },
      });
    }
  }

  // Inbox triage is committed on its own so an AI Apply event problem can never
  // hold up the existing email workflow. Receipt events are evidence only and
  // idempotent; a failed insert is logged and the triage stands.
  const triageUpdate = `UPDATE email_communications SET
       ai_relevant = $1::boolean, ai_category = $2::text, ai_confidence = $3::numeric, ai_summary = $4::text,
       ai_matched_application_id = $5::uuid, needs_reply = $6::boolean, replied_at = $8::timestamptz,
       response_due_at = CASE WHEN $6 THEN $9::timestamptz + interval '24 hours' ELSE NULL END,
       workflow_state = CASE WHEN $6 THEN 'needs_action' WHEN NOT $1 THEN 'suppressed' WHEN $8::timestamptz IS NOT NULL THEN 'resolved' ELSE 'observed' END,
       ai_evidence = jsonb_build_object('category', $2, 'confidence', $3, 'summary', $4, 'matched_application_id', $5),
       triaged_at = now()
       WHERE id = $7::uuid`;
  const triageValues = [triage.relevant, triage.category, triage.confidence, triage.summary,
    triage.matchedApplicationId, stillNeedsReply, id, repliedAt, row.sent_at];
  await execute(triageUpdate, triageValues);
  if (ticketEvents.length) {
    try {
      await sql().transaction(tx => ticketEvents.map(event => emitTicketEvent(tx, event)));
    } catch {
      console.error("[AI Apply] Receipt evidence event was not recorded; inbox triage is unaffected.");
    }
  }

  if (!triage.relevant) return;
  await logWorkflowEvent({ candidateId: row.candidate_id, applicationId: triage.matchedApplicationId, emailCommunicationId: id, eventType: "email_triaged_relevant", payload: { category: triage.category, confidence: triage.confidence, needsReply: triage.needsReply } });

  try {
    const labelName = triage.category === "interview_invite" || triage.category === "scheduling" ? "TalentOS/Interview" : triage.category === "offer" ? "TalentOS/Offer" : "TalentOS/Recruiter";
    const labelId = await ensureUserLabel(accessToken, labelName);
    const addLabels = [labelId];
    if (["interview_invite", "scheduling", "offer", "recruiter_reply"].includes(triage.category)) addLabels.push("STARRED");
    await modifyMessage(accessToken, row.gmail_message_id, addLabels);
    await execute(
      `UPDATE email_communications
          SET gmail_label_ids = ARRAY(
                SELECT DISTINCT unnest(COALESCE(gmail_label_ids, '{}') || $1::text[])
              ),
              gmail_is_starred = $2
        WHERE id = $3::uuid`,
      [addLabels, addLabels.includes("STARRED"), id],
    );
  } catch (labelError) {
    console.warn("[Gmail sync] Could not apply Gmail label/star:", labelError);
  }

  // Every relevant message becomes an application timeline note. It is kept
  // internal by default and is deduplicated by source email.
  if (triage.matchedApplicationId) {
    await execute(
      `INSERT INTO application_email_links
         (application_id, email_communication_id, match_method, match_confidence)
       VALUES ($1, $2, 'ai', $3::numeric)
       ON CONFLICT (application_id, email_communication_id) DO UPDATE
         SET match_confidence = EXCLUDED.match_confidence`,
      [triage.matchedApplicationId, id, triage.confidence],
    );
    await execute(
      `INSERT INTO application_comments
         (application_id, commenter_name, body, visible_to_candidate, source_type, email_communication_id, ai_confidence)
       VALUES ($1, 'Email Triage (AI)', $2, false, 'email_ai', $3, $4::numeric)
       ON CONFLICT (email_communication_id) WHERE email_communication_id IS NOT NULL DO NOTHING`,
      [triage.matchedApplicationId, triage.summary || `Relevant ${triage.category.replace("_", " ")} email detected.`, id, triage.confidence]
    );
  }

  if (row.direction === "inbound" && triage.matchedApplicationId && (triage.category === "interview_invite" || triage.category === "scheduling")) {
    try {
      const [extracted, parts] = await Promise.all([
        extractInterviewDetails(row.subject, bodyText).catch(() => null),
        getGmailCalendarParts(accessToken, row.gmail_message_id).catch(() => null),
      ]);
      const calendar = parts ? getSingleInterviewCalendarInvite(parts) : null;
      const subject = row.subject ?? "";
      const bookingKey = parts?.length === 0 ? await getInterviewBookingIdentity(bodyText) : null;
      const bookingCancelled = /\b(?:meeting|interview)\b.{0,120}\b(?:cancelled|canceled)\b/i.test(subject);
      const invite = calendar ?? (bookingKey ? {
        key: bookingKey, sequence: 0, versionAt: row.sent_at, cancelled: bookingCancelled,
        scheduledAt: null, timeZone: null, durationMinutes: null,
      } : null);
      const availabilityRequest = !invite && (/\binterview availability\b/i.test(subject)
        || /\bplease confirm if you are available\b/i.test(bodyText));
      const scheduledAt = calendar ? calendar.scheduledAt
        : !availabilityRequest && extracted?.scheduledAt && extracted.confidence >= INTERVIEW_EXTRACTION_CONFIDENCE
          && /(?:Z|[+-]\d{2}:\d{2})$/i.test(extracted.scheduledAt) && Number.isFinite(Date.parse(extracted.scheduledAt))
          ? new Date(extracted.scheduledAt).toISOString() : null;
      const durationMinutes = invite?.durationMinutes ?? extracted?.durationMinutes ?? null;
      if (extracted || invite) await execute("UPDATE email_communications SET interview_details = $1 WHERE id = $2",
        [JSON.stringify({ ...extracted, scheduledAt, durationMinutes, timezone: invite?.timeZone ?? extracted?.timezone ?? null }), id]);
      const cancelled = invite?.cancelled ?? /\b(cancel(?:led|ed|lation)?|no longer moving forward|position has been filled)\b/i.test(subject);
      const rescheduleHint = /\b(reschedul(?:e[ds]?|ing)|new time|different time|calendar update)\b/i.test(subject)
        || /\b(?:has been|was|is now) rescheduled\b/i.test(bodyText);
      if (parts && (parts.length === 0 || invite)) await syncInterviewEmail({
        applicationId: triage.matchedApplicationId, emailId: id, sentAt: row.sent_at,
        invite, scheduledAt, durationMinutes, timeZone: invite?.timeZone ?? extracted?.timezone ?? null,
        location: extracted?.location ?? null, meetingLink: extracted?.meetingLink ?? null, cancelled, rescheduleHint,
      }).catch((error) => console.warn("[Gmail sync] Could not persist interview schedule:", (error as { code?: string }).code ?? "unknown"));
      if (cancelled) {
        await execute(
          `INSERT INTO action_items (candidate_id, application_id, email_communication_id, type, title, description, priority, status, resolution_rule, dedupe_key)
           VALUES ($1, $2, $3, 'interview_followup', 'Interview cancellation requires review', 'An email appears to cancel or withdraw an interview. Confirm the application stage and notify the candidate if needed.', 'high', 'open', 'manual_only', $4)
           ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
          [row.candidate_id, triage.matchedApplicationId, id, `email:${id}:interview-cancelled`]
        );
      }
      if (scheduledAt && !cancelled) {
        const conflict = await queryOne<{ id: string }>(
          `SELECT s.id FROM interview_schedules s
           JOIN applications a ON a.id = s.application_id
           WHERE a.candidate_id = $1 AND s.application_id <> $2
             AND s.scheduled_at IS NOT NULL
             AND s.scheduled_at < ($3::timestamptz + ($4 * interval '1 minute'))
             AND (s.scheduled_at + (COALESCE(s.duration_minutes, 60) * interval '1 minute')) > $3::timestamptz
           LIMIT 1`,
          [row.candidate_id, triage.matchedApplicationId, scheduledAt, durationMinutes || 60]
        );
        if (conflict) {
          await execute(
            `INSERT INTO action_items (candidate_id, application_id, email_communication_id, type, title, description, priority, status, resolution_rule, dedupe_key)
             VALUES ($1, $2, $3, 'calendar_conflict', 'Interview calendar conflict detected', 'Another interview overlaps this scheduled time. AE must resolve the conflict.', 'urgent', 'open', 'manual_only', $4)
             ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
            [row.candidate_id, triage.matchedApplicationId, id, `email:${id}:calendar-conflict`]
          );
        }
      }
      await execute(
        `INSERT INTO action_items (candidate_id, application_id, email_communication_id, type, title, description, priority, status, resolution_rule, dedupe_key)
         VALUES ($1, $2, $3, 'interview_followup', $4, $5, 'urgent', 'open', 'manual_or_thread_reply', $6)
         ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
        [row.candidate_id, triage.matchedApplicationId, id, scheduledAt && !cancelled ? "Interview detected — confirm attendance" : "Interview email detected — review details", scheduledAt && !cancelled ? scheduledAt : "Interview logistics need AE review.", `email:${id}:interview`]
      );
      await execute("UPDATE action_items SET due_at = COALESCE(due_at, $2::timestamptz + interval '24 hours') WHERE email_communication_id = $1 AND status = 'open'", [id, row.sent_at]);
    } catch (interviewError) {
      console.warn("[Gmail sync] Interview extraction failed:", interviewError);
    }
  }

  if (triage.category === "application_confirmation" && stillNeedsReply && !triage.matchedApplicationId && verdict.senderClass === "human" && taskAllowedByRule) {
    await execute(
      `INSERT INTO action_items (candidate_id, email_communication_id, type, title, description, suggested_action, priority, status, resolution_rule, dedupe_key)
       VALUES ($1, $2, 'untracked_application', 'Application found outside TalentOS', $3, 'AE: confirm company and role, then add the application manually.', 'high', 'open', 'manual_only', $4)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [row.candidate_id, id, triage.summary, `email:${id}:untracked-application`]
    );
    await execute("UPDATE action_items SET due_at = COALESCE(due_at, $2::timestamptz + interval '24 hours') WHERE email_communication_id = $1 AND type = 'untracked_application'", [id, row.sent_at]);
    return;
  }

  const stageTarget = emailStageTarget(triage.category);
  // A status-change proposal is only meaningful when it would move the
  // matched application to a different status. The approval list and
  // decision service apply the same check again at read/decision time to
  // cover a status change that races this request.
  const proposedFromStatus = triage.matchedApplicationId
    ? applications.find((a) => a.applicationId === triage.matchedApplicationId)?.status ?? null
    : null;
  const stageChangeRequired = Boolean(stageTarget && proposedFromStatus && proposedFromStatus !== stageTarget);
  const policy = policyOverride ?? (await loadEmailTriagePolicy());
  const decision = decideStatusWrite(policy, {
    category: triage.category,
    confidence: triage.confidence,
    hasMatchedApplication: Boolean(triage.matchedApplicationId),
    // Treat a same-status signal as having no stage target. This keeps both
    // auto-write and human-approval paths from creating a no-op status task.
    stageTarget: stageChangeRequired ? stageTarget : null,
  });
  const proposalRequested = decision.action === "propose";
  if (proposalRequested) {
    // Keep uncertain stage changes in the human approval queue. A reply in
    // the email thread must never auto-close this manual-only decision.
    const priority = triage.category === "offer" ? "urgent" : (triage.category === "interview_invite" || triage.category === "rejection") ? "high" : "normal";
    await execute(
      `INSERT INTO action_items
         (candidate_id, application_id, email_communication_id, type, title, description, priority, status,
          resolution_rule, dedupe_key, proposed_status, proposed_from_status, ai_confidence, proposal_source,
          approval_policy_at_creation)
       VALUES ($1, $2, $3, 'status_change_approval', $4, $5, $6, 'open',
               'manual_only', $7, $8, $9, $10, 'email_triage', $11)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [
        row.candidate_id, triage.matchedApplicationId, id,
        `AI proposes moving application to "${stageTarget}"`,
        triage.summary, priority, `email:${id}:status-approval`,
        stageTarget, proposedFromStatus, triage.confidence, policy.policy,
      ],
    );
  }
  const canAutoWrite = decision.action === "auto_write" && (!senderRule || senderRule.can_change_stage);

  if (canAutoWrite) {
    const result = await changeApplicationStatus({
      applicationId: triage.matchedApplicationId!,
      toStatus: stageTarget!,
      actorType: "ai",
      actorName: "Email Triage (AI)",
      source: "email_ai",
      reason: triage.summary || `Email classified as ${triage.category}.`,
      emailCommunicationId: id,
      confidence: triage.confidence,
    });
    if (result.changed) {
      return;
    }
  }

  if (proposalRequested || !taskAllowedByRule || !stillNeedsReply) return;

  // A sender that structurally can't receive a reply, or a job-board
  // "application invite" alert (the exact shape behind the historical
  // needs_reply backlog - see gmailSuppression.ts), never gets a generic
  // action item either: there is nothing an AE can actually do with it.
  if (verdict.senderClass !== "human" || triage.category === "application_invite") return;

  // Same corrected needsReply as the email_communications UPDATE above -
  // otherwise a no-reply/job-board sender would still generate a
  // "needs_reply / high priority" action item even though the stored
  // column says false, leaving the actual dashboard backlog undefused.
  const type = "needs_reply";
  const priority = triage.category === "offer" ? "urgent" : "high";
  await execute(
    `INSERT INTO action_items
       (candidate_id, application_id, email_communication_id, type, title, description, suggested_action, priority, status,
        resolution_rule, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', 'manual_or_thread_reply', $9)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [
      row.candidate_id,
      triage.matchedApplicationId,
      id,
      type,
      "Candidate email needs a reply",
      triage.summary,
      triage.suggestedStatus ? `Consider updating application status to "${triage.suggestedStatus}"` : null,
      priority,
      `email:${id}:action`,
    ]
  );
  await execute("UPDATE action_items SET due_at = COALESCE(due_at, $2::timestamptz + interval '24 hours') WHERE email_communication_id = $1 AND status = 'open'", [id, row.sent_at]);
}

async function emitBoundCandidateReplyEvents(id: string, row: {
  candidate_id: string | null; from_email: string | null; direction: string; gmail_thread_id: string | null;
}) {
  if (row.direction !== "inbound" || !row.candidate_id || !row.from_email || !row.gmail_thread_id ||
      !await isCandidateQuestionThreadStoreAvailable()) return;

  const bindings = await query<{ applicationId: string; requestId: string; questionIndex: number }>(
    `SELECT t.application_id::text AS "applicationId", t.request_id::text AS "requestId", t.question_index AS "questionIndex"
       FROM ai_apply_candidate_question_threads t
       JOIN candidates c ON c.id=t.candidate_id
      WHERE t.active=true AND t.candidate_id=$1::uuid AND t.gmail_thread_id=$2
        AND lower(c.email)=lower($3)`, [row.candidate_id, row.gmail_thread_id, row.from_email]);
  if (!isBoundCandidateReply({ direction: row.direction, candidateIdMatches: true,
    threadMatches: bindings.length > 0, senderMatchesApprovedCandidate: bindings.length > 0 })) return;

  const events: TicketEventInput[] = bindings.map((binding) => ({
    applicationId: binding.applicationId, candidateId: row.candidate_id!, requestId: id,
    stage: "candidate_reply", eventType: "candidate_reply_ingested", actorType: "candidate",
    idempotencyKey: `candidate_reply_ingested:${id}:${binding.requestId}:${binding.questionIndex}`,
    payload: { questionRequestId: binding.requestId, questionIndices: [binding.questionIndex],
      threadMatchedBySystem: true, candidateMatchedBySystem: true },
  }));
  if (events.length) {
    await sql().transaction(tx => events.map(event => emitTicketEvent(tx, event)));
  }
}

async function escalateOverdueActionItems() {
  const overdue = await query<{ id: string; candidate_id: string; application_id: string | null; priority: string }>(
    `SELECT id, candidate_id, application_id, priority FROM action_items
     WHERE status IN ('open', 'in_progress') AND due_at IS NOT NULL AND due_at < now()
       AND (email_communication_id IS NULL OR EXISTS (
         SELECT 1 FROM email_communications mail
          WHERE mail.id = action_items.email_communication_id
            AND mail.sent_at >= now() - interval '7 days'
       ))
       AND escalated_at IS NULL`
  );
  for (const item of overdue) {
    await execute("UPDATE action_items SET priority = 'urgent', escalated_at = now(), escalation_count = escalation_count + 1 WHERE id = $1", [item.id]);
    await logWorkflowEvent({ candidateId: item.candidate_id, applicationId: item.application_id, actionItemId: item.id, eventType: "action_item_escalated", payload: { previousPriority: item.priority } });
  }
  const overdueEmails = await query<{ id: string; candidate_id: string; ai_matched_application_id: string | null; escalation_level: number }>(
    `SELECT id, candidate_id, ai_matched_application_id, escalation_level
       FROM email_communications
      WHERE needs_reply = true AND replied_at IS NULL
        AND response_due_at IS NOT NULL AND response_due_at < now()
        AND sent_at >= now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM email_communications outbound
          WHERE outbound.gmail_thread_id = email_communications.gmail_thread_id
            AND outbound.direction = 'outbound' AND outbound.sent_at >= email_communications.sent_at)
        AND escalation_level < 2`
  );
  for (const email of overdueEmails) {
    await execute("UPDATE email_communications SET escalation_level = escalation_level + 1, last_escalated_at = now(), workflow_state = 'needs_action' WHERE id = $1", [email.id]);
    await logWorkflowEvent({ candidateId: email.candidate_id, applicationId: email.ai_matched_application_id, emailCommunicationId: email.id, eventType: "email_response_escalated", payload: { previousEscalationLevel: email.escalation_level } });
  }
  return overdue.length + overdueEmails.length;
}

async function enforceEmailRetention() {
  await execute(
    `DELETE FROM email_communications ec
     USING candidates c
     WHERE ec.candidate_id = c.id
       AND ec.sent_at < now() - (interval '1 day' * c.email_retention_days)`
  );
  await execute(
    `DELETE FROM candidate_email_drafts d
     USING candidates c
     WHERE d.candidate_id = c.id
       AND d.created_at < now() - (interval '1 day' * c.email_retention_days)`
  );
}

async function logWorkflowEvent(params: {
  candidateId: string;
  applicationId?: string | null;
  actionItemId?: string | null;
  emailCommunicationId?: string | null;
  eventType: string;
  payload?: Record<string, unknown>;
}) {
  await execute(
    `INSERT INTO candidate_workflow_events
       (candidate_id, application_id, action_item_id, email_communication_id, event_type, actor_type, payload)
     VALUES ($1, $2, $3, $4, $5, 'ai', $6)`,
    [params.candidateId, params.applicationId || null, params.actionItemId || null, params.emailCommunicationId || null, params.eventType, JSON.stringify(params.payload || {})]
  );
}

async function enqueueOverdueFollowUps() {
  // Anything sitting unreplied past the threshold, that hasn't already been
  // queued, gets nudged into the existing email_sequences/email_queue engine —
  // no new sequencing logic, just a trigger into what's already built.
  const overdue = await query<{ id: string; candidate_id: string }>(
    `SELECT id, candidate_id FROM email_communications
     WHERE needs_reply = true AND replied_at IS NULL
       AND sent_at < now() - interval '${UNREPLIED_FOLLOWUP_HOURS} hours'
       AND sent_at >= now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM email_communications outbound
         WHERE outbound.gmail_thread_id = email_communications.gmail_thread_id
           AND outbound.direction = 'outbound' AND outbound.sent_at >= email_communications.sent_at)`
  );

  if (overdue.length === 0) return 0;

  const sequence = await queryOne<{ id: string }>(
    "SELECT id FROM email_sequences WHERE trigger_event = 'gmail_unreplied' AND is_active = true LIMIT 1"
  );
  if (!sequence) return 0; // no sequence configured for this trigger yet — nothing to enqueue into

  const firstStep = await queryOne<{ step_number: number; template_id: string; delay_hours: number }>(
    "SELECT step_number, template_id, delay_hours FROM email_sequence_steps WHERE sequence_id = $1 ORDER BY step_number ASC LIMIT 1",
    [sequence.id]
  );
  if (!firstStep) return 0;

  let enqueued = 0;
  for (const row of overdue) {
    const already = await queryOne<{ id: string }>(
      "SELECT id FROM email_queue WHERE candidate_id = $1 AND sequence_id = $2 AND status = 'pending'",
      [row.candidate_id, sequence.id]
    );
    if (already) continue;
    await execute(
      `INSERT INTO email_queue (candidate_id, sequence_id, step_number, template_id, delay_hours, trigger_at, status)
       VALUES ($1, $2, $3, $4, $5, now(), 'pending')`,
      [row.candidate_id, sequence.id, firstStep.step_number, firstStep.template_id, firstStep.delay_hours]
    );
    enqueued++;
  }
  return enqueued;
}

async function cleanKnownNonActionableTasks() {
  // Older triage versions could create reply tasks for job-board alerts before
  // sender-class guardrails ran. Keep the email rows for search/audit, but
  // remove the false AE workload deterministically and reversibly.
  const result = await execute(
    `UPDATE action_items ai
        SET status = 'dismissed', resolved_at = COALESCE(resolved_at, now()),
            decision_note = COALESCE(decision_note, 'Automatically dismissed: non-actionable job-board sender')
      FROM email_communications ec
     WHERE ai.email_communication_id = ec.id
       AND ai.type IN ('needs_reply', 'status_change_review', 'untracked_application')
       AND ai.status IN ('open', 'in_progress')
       AND (ec.suppression_rule LIKE 'job_board:%'
            OR lower(COALESCE(ec.from_email, '')) ~ '(indeed|ziprecruiter|glassdoor|monster|linkedin|careerbuilder)')
       AND lower(COALESCE(ec.from_email, '')) NOT LIKE '%recruiter%'
       AND lower(COALESCE(ec.from_email, '')) NOT LIKE '%hiring%'`,
  );
  return result.rowCount;
}

async function triageStoredBacklog(candidateId: string, accessToken: string, limit: number) {
  if (limit <= 0) return 0;
  const rows = await query<{ id: string }>(
    `SELECT id FROM email_communications
      WHERE candidate_id = $1 AND triaged_at IS NULL
      ORDER BY sent_at ASC, id ASC LIMIT $2`,
    [candidateId, limit],
  );
  let processed = 0;
  for (const row of rows) {
    try {
      await triageStoredMessage(row.id, accessToken);
      processed++;
    } catch (error: any) {
      // Backlog triage is independent of mailbox replication. Keep the row
      // untriaged for retry, but never fail the account's sync run/cursor.
      console.warn(`[Gmail sync] Backlog triage failed for ${row.id}; keeping it queued: ${error?.message || error}`);
    }
  }
  return processed;
}

// Shared-mailbox counterpart to triageStoredBacklog: the shared inbox has
// messages spanning many different candidates (plus still-unassigned ones,
// explicitly excluded here - see triageStoredMessage's own candidate_id
// guard), so there is no single candidateId to scope the sweep to.
async function triageStoredBacklogAny(accessToken: string, limit: number) {
  if (limit <= 0) return 0;
  const rows = await query<{ id: string }>(
    `SELECT id FROM email_communications
      WHERE candidate_id IS NOT NULL AND triaged_at IS NULL
      ORDER BY sent_at ASC, id ASC LIMIT $1`,
    [limit],
  );
  let processed = 0;
  for (const row of rows) {
    try {
      await triageStoredMessage(row.id, accessToken);
      processed++;
    } catch (error: any) {
      console.warn(`[Gmail sync] Backlog triage failed for ${row.id}; keeping it queued: ${error?.message || error}`);
    }
  }
  return processed;
}

async function indexAccountMail(message: GmailMessage, account: GmailAccountRow,
  verdict = classifyGmailMessage(message)): Promise<boolean> {
  const originalSender = parseForwardedHeaders(message.bodyText)?.from || message.from;
  const category = !isPersonalTransactionalSender(originalSender) && (
    classifyAccountMail({ direction: message.direction, subject: message.subject, bodyText: "" }) ||
    (verdict.suppress && (verdict.reason === "non_actionable_account" || verdict.reason === "non_actionable_application")
      ? classifyAccountMail(message) : null)
  );
  if (!category) return false;
  const match = account.candidate_id ? { candidateId: account.candidate_id, method: null } : await matchCandidateForMessage({
    gmailThreadId: message.threadId, fromEmail: message.from, toEmails: message.to,
    subject: message.subject, bodyText: message.bodyText,
  });
  await saveAccountMailMetadata({ message, accountId: account.id,
    candidateId: match.candidateId, matchMethod: match.method, category });
  return true;
}

async function backfillRecentAccountMail(account: GmailAccountRow, accessToken: string): Promise<number> {
  const state = await getAccountMailBackfill(account.id);
  if (state?.completed_at) return 0;
  const page = await listMessageIds(accessToken, "newer_than:30d in:anywhere -in:spam -in:trash",
    state?.next_page_token || undefined, SYNC_BATCH_MESSAGES);
  const messages = await mapWithConcurrency(page.messages || [], MESSAGE_FETCH_CONCURRENCY, async item => {
    try { return await getMessage(accessToken, item.id, account.email); }
    catch (error: any) { if (error?.status === 404 || error?.status === 410) return null; throw error; }
  });
  let indexed = 0;
  for (const message of messages) if (message && await indexAccountMail(message, account)) indexed++;
  await saveAccountMailBackfill(account.id, page.nextPageToken || null);
  return indexed;
}

export async function runGmailSync(options: { retryErrored?: boolean; backfillAccountMail?: boolean; startFromNow?: boolean } = {}): Promise<{ accounts: SyncOutcome[]; followUpsEnqueued: number }> {
  // SHARED MAILBOX MODE (single Gmail inbox redesign, Sept 2026): the sync
  // loop now targets the one shared, forwarded-to mailbox instead of one
  // mailbox per candidate. listActiveCandidateGmailAccounts() above is left
  // fully intact - not deleted - so existing candidate-owned connections
  // and this whole per-candidate code path keep working if this is ever
  // reverted; see Planning MD Files/"TalentOS — Single Shared Gmail Inbox
  // Redesign 6 August 2026.md". To revert: change the two lines below back
  // to `const accounts = await listActiveCandidateGmailAccounts(Boolean(options.retryErrored));`
  const sharedAccount = await listActiveSharedGmailAccount(Boolean(options.retryErrored));
  const accounts: GmailAccountRow[] = sharedAccount ? [sharedAccount] : [];
  const outcomes: SyncOutcome[] = [];

  for (const accountRow of accounts) {
    const outcome: SyncOutcome = { accountId: accountRow.id, candidateId: accountRow.candidate_id, fetched: 0, triaged: 0, suppressed: 0, unmatched: 0 };
    const locked = await tryAccountLock(accountRow.id);
    if (!locked) {
      outcome.busy = true;
      outcomes.push(outcome);
      continue;
    }
    const startedAt = Date.now();
    let pauseSeconds = 0;
    try {
      const account = await getDecryptedGmailAccount(accountRow.id);
      if (!account) continue;

      const accessToken = await ensureFreshAccessToken(account);
      if (options.startFromNow) {
        // Requested by a person who does not want the older mail. Nothing in
        // Gmail changes; the gap is reported so it can be read later.
        const profile = await getProfile(accessToken);
        if (!profile.historyId) throw new Error("Gmail profile returned no history cursor");
        const previous = await queryOne<{ last_synced_at: string | Date | null }>(
          "SELECT last_synced_at FROM integration_accounts WHERE id = $1", [accountRow.id]);
        await updateGmailHistoryId(accountRow.id, profile.historyId);
        const from = previous?.last_synced_at ? new Date(previous.last_synced_at).toISOString() : null;
        outcome.skipped = { from, to: new Date().toISOString() };
        console.warn(`[Gmail sync] Sync point moved to now; mail since ${from ?? "the start"} was skipped (cursor ${account.gmail_history_id ?? "none"} to ${profile.historyId})`);
        outcomes.push(outcome);
        continue;
      }
      let fetchResult = await fetchNewMessageIds(accessToken, account);
      let pages = 0;
      let processedMessages = 0;
      let triagedMessages = 0;
      while (true) {
        const messages = (await mapWithConcurrency(fetchResult.ids, MESSAGE_FETCH_CONCURRENCY, async (messageId) => {
          try {
            return await getMessage(accessToken, messageId, account.email);
          } catch (error: any) {
            // A rejected access token must abort the batch so the account
            // cursor is not advanced past messages that could not be read.
            // The outer handler expires the cached token and lets the next
            // scheduled run refresh it silently.
            if (classifyGmailSyncFailure(error).kind === "refresh_access_token") throw error;
            // Deleted messages no longer need importing. Transient failures
            // must keep the cursor unchanged so a later push can retry.
            if (error?.status !== 404 && error?.status !== 410) throw error;
            console.warn(`[Gmail sync] Skipping message ${messageId}: ${error?.message || error}`);
            return null;
          }
        }))
          .filter((msg): msg is GmailMessage => Boolean(msg));
        for (const msg of messages) {
          let storedId: string | null = null;
          // account.candidate_id is set for a (retired, but still-supported)
          // per-candidate mailbox; null for the shared mailbox, in which
          // case every message must be matched deterministically - see
          // candidateEmailMatcher.ts. Unmatched messages are rejected before
          // persistence instead of being guessed or placed in an unassigned
          // database queue.
          let resolvedCandidateId: string | null = account.candidate_id;
          try {
            const filterVerdict = classifyGmailMessage(msg);
            if (await indexAccountMail(msg, account, filterVerdict)) {
              outcome.accountMail = (outcome.accountMail || 0) + 1;
              outcome.suppressed++;
              processedMessages++;
              continue;
            }
            // Both hard suppression and the former recoverable-hide tier are
            // excluded from the shared mailbox database. The product inbox is
            // intentionally limited to actionable job communication now.
            if (filterVerdict.suppress || filterVerdict.storeButHide) {
              outcome.suppressed++;
              processedMessages++;
              continue;
            }
            let matchMethod: CandidateMatchMethod | null = null;
            if (!resolvedCandidateId) {
              const match = await matchCandidateForMessage({
                gmailThreadId: msg.threadId,
                fromEmail: msg.from,
                toEmails: msg.to,
                subject: msg.subject,
                bodyText: msg.bodyText,
              });
              resolvedCandidateId = match.candidateId;
              matchMethod = match.method;
            }
            // A shared mailbox message without a unique candidate identity is
            // not safe to persist. Keeping it as candidate_id=NULL created an
            // ever-growing unassigned queue and made candidate filtering
            // unreliable. Reject it before storeRawMessage().
            if (!resolvedCandidateId) {
              outcome.unmatched = (outcome.unmatched || 0) + 1;
              processedMessages++;
              continue;
            }
            storedId = await storeRawMessage(resolvedCandidateId, account.id, msg, matchMethod);
            outcome.fetched++;
          } catch (replicationError: any) {
            // A failed persistence must not advance the history cursor.
            console.warn(`[Gmail sync] Message replication failed for ${msg.id}; cursor remains unchanged: ${replicationError?.message || replicationError}`);
            throw replicationError;
          }
        // Mailbox replication is the critical path.  AI triage is deliberately
        // capped so a large historical page cannot hold the Gmail cursor open
        // for minutes; subsequent scheduled runs continue triage safely.
        // Every stored shared-mailbox message has a candidate identity, so no
        // unassigned row can consume a triage slot.
        if (storedId && resolvedCandidateId && triagedMessages < TRIAGE_MESSAGES_PER_RUN
          && Date.now() - startedAt < SYNC_TIME_BUDGET_MS) {
          try {
            await triageStoredMessage(storedId, accessToken);
            outcome.triaged++;
            triagedMessages++;
          } catch (triageError: any) {
            // Triage is secondary to mailbox replication. A malformed sender
            // rule or nullable AI field must not stop the backfill cursor.
            console.warn(`[Gmail sync] Triage failed for ${storedId}; keeping message for retry: ${triageError?.message || triageError}`);
          }
          processedMessages++;
        }
          processedMessages++;
        }
        pages++;
        if (fetchResult.fromHistory) break;
        await updateGmailBackfillState(accountRow.id, fetchResult.nextBackfillPageToken, fetchResult.backfillComplete);
        if (fetchResult.backfillComplete || pages >= BACKFILL_PAGES_PER_RUN || processedMessages >= BACKFILL_MESSAGES_PER_RUN || Date.now() - startedAt >= SYNC_TIME_BUDGET_MS) break;
        const nextPage = await listMessageIds(accessToken, backfillQuery(account), fetchResult.nextBackfillPageToken ?? undefined, SYNC_BATCH_MESSAGES);
        fetchResult = {
          ids: Array.from(new Set((nextPage.messages ?? []).map((message) => message.id))),
          nextBackfillPageToken: nextPage.nextPageToken ?? null,
          backfillComplete: !nextPage.nextPageToken,
          fromHistory: false,
          historyId: null,
        };
      }
      if (fetchResult.fromHistory) {
        await updateGmailHistoryId(accountRow.id, fetchResult.historyId || account.gmail_history_id!);
      } else if (fetchResult.backfillComplete) {
        const profile = await getProfile(accessToken);
        if (profile.historyId) await updateGmailHistoryId(accountRow.id, profile.historyId);
      }
      if (fetchResult.moreHistory || !fetchResult.backfillComplete) {
        outcome.moreToSync = true;
        pauseSeconds = CATCH_UP_PAUSE_SECONDS;
      }
      // Continue older untriaged rows independently of mailbox replication so
      // the queue drains across scheduled runs instead of only classifying the
      // messages imported in the current page.
      const backlogTriaged = account.candidate_id
        ? await triageStoredBacklog(account.candidate_id, accessToken, TRIAGE_MESSAGES_PER_RUN)
        : await triageStoredBacklogAny(accessToken, TRIAGE_MESSAGES_PER_RUN);
      outcome.triaged += backlogTriaged;
      if (options.backfillAccountMail && !outcome.moreToSync && Date.now() - startedAt < SYNC_TIME_BUDGET_MS) {
        pauseSeconds = CATCH_UP_PAUSE_SECONDS;
        try { outcome.accountMail = (outcome.accountMail || 0) + await backfillRecentAccountMail(account, accessToken); }
        catch (error: any) { console.warn(`[Gmail sync] Account-mail backfill will retry: ${error?.message || error}`); }
      }
    } catch (err: any) {
      const failure = classifyGmailSyncFailure(err);
      if (failure.quotaExceeded) pauseSeconds = QUOTA_PAUSE_SECONDS;
      console.warn(`[Gmail sync] Run stopped (${failure.storedCode}${failure.quotaExceeded ? ", quota" : ""}): ${String(err?.message || err).slice(0, 300)}`);
      outcome.error = failure.userMessage;
      outcome.retryable = failure.kind !== "reauthorize";
      if (failure.kind === "reauthorize") {
        await markGmailAccountError(accountRow.id, failure.storedCode);
      } else if (failure.kind === "refresh_access_token") {
        await recordGmailAccountSyncIssue(accountRow.id, "access_token_refresh_pending");
      } else {
        // Network, provider, and database hiccups do not mean the OAuth grant
        // is invalid. Keep the mailbox active so cron retries it without
        // asking a manager to reconnect Gmail.
        await recordGmailAccountSyncIssue(accountRow.id, "provider_retry_pending");
      }
    } finally {
      await releaseAccountLock(accountRow.id, pauseSeconds);
    }
    outcomes.push(outcome);
  }

  // Every account above already replicated (or cleanly errored) independently
  // of these housekeeping steps - a transient failure here must not turn a
  // real mailbox sync into a reported failure. Confirmed as the root cause of
  // the "Sync Gmail" button appearing broken: these four ran unguarded, so
  // any one of them throwing (a Neon hiccup, a bad row) failed this whole
  // function's promise even though every account's mail had already landed
  // in email_communications moments earlier in the loop above.
  let followUpsEnqueued = 0;
  try { await escalateOverdueActionItems(); } catch (err: any) { console.warn(`[Gmail sync] escalateOverdueActionItems failed (non-fatal): ${err?.message || err}`); }
  try { await cleanKnownNonActionableTasks(); } catch (err: any) { console.warn(`[Gmail sync] cleanKnownNonActionableTasks failed (non-fatal): ${err?.message || err}`); }
  try { await enforceEmailRetention(); } catch (err: any) { console.warn(`[Gmail sync] enforceEmailRetention failed (non-fatal): ${err?.message || err}`); }
  try { followUpsEnqueued = await enqueueOverdueFollowUps(); } catch (err: any) { console.warn(`[Gmail sync] enqueueOverdueFollowUps failed (non-fatal): ${err?.message || err}`); }
  return { accounts: outcomes, followUpsEnqueued };
}

export async function registerGmailWatches() {
  const topic = process.env.GMAIL_PUBSUB_TOPIC;
  if (!topic) throw new Error("GMAIL_PUBSUB_TOPIC is not configured");
  // SHARED MAILBOX MODE - see the matching comment in runGmailSync(). Revert
  // by changing this back to `await listActiveCandidateGmailAccounts(false)`.
  const sharedAccount = await listActiveSharedGmailAccount(false);
  const accounts: GmailAccountRow[] = sharedAccount ? [sharedAccount] : [];
  const results: Array<{ accountId: string; ok: boolean; error?: string }> = [];
  for (const row of accounts) {
    try {
      const account = await getDecryptedGmailAccount(row.id);
      if (!account) continue;
      const token = await ensureFreshAccessToken(account);
      const watch = await watchGmailMailbox(token, topic);
      await saveGmailWatch(row.id, crypto.randomUUID(), watch.expiration, watch.historyId);
      results.push({ accountId: row.id, ok: true });
    } catch (error: any) { results.push({ accountId: row.id, ok: false, error: error?.message || "watch_failed" }); }
  }
  return results;
}
