// Minutes-and-transcript email for confirmed candidate calls. One row per call and
// recipient in call_emails. Nothing is sent unless CALL_EMAIL_ENABLED=true.
//
// A lost email can be sent by hand; a duplicate cannot be recalled. So a send whose
// outcome is unknown (timeout, gateway error, crash mid-send) is marked failed and
// never retried. Only definite rejections are retried, up to MAX_ATTEMPTS.
import { execute, query, queryOne } from "@/server/db/neon";
import { CATEGORY_LABELS, isCallCategory, outreachSql, wrongStyleSql } from "@/lib/calls/categories";
import { isGraphMailConfigured, sendGraphMail } from "@/lib/msGraphMail";

export const CALL_EMAIL_RECIPIENT = "am@skarion.com";
export const OUTREACH_EMAIL_RECIPIENT = "outreach@skarion.com";
const MAX_ATTEMPTS = 3;
const BATCH_SIZE = 3;
// Set on the row just before the mail leaves, so an expired lease shows whether it may have gone.
const DISPATCHING = "dispatching";

// Who a call's minutes go to: the account managers for a confirmed candidate call, the outreach
// team for an outreach or consultation call. Other calls are not emailed to anyone.
const CANDIDATE_CALL = "r.kind = 'candidate' AND r.match_state = 'confirmed' AND r.candidate_id IS NOT NULL";
const OUTREACH_CALL = outreachSql("r");

// A call whose minutes could not be written, or were written for another kind of call, waits.
const eligible = (recipient: string) =>
  `((${recipient} = '${CALL_EMAIL_RECIPIENT}' AND ${CANDIDATE_CALL}) OR (${recipient} = '${OUTREACH_EMAIL_RECIPIENT}' AND ${OUTREACH_CALL}))`
  + " AND r.processing_state = 'ready'"
  + " AND (COALESCE(r.processing_error, '') NOT LIKE 'needs_review%'"
  + " OR EXISTS (SELECT 1 FROM call_minutes m WHERE m.call_id = r.id AND btrim(m.overview) <> ''))"
  + ` AND NOT EXISTS (SELECT 1 FROM call_minutes m WHERE m.call_id = r.id AND ${wrongStyleSql("r")})`;

/** Queues the email for a call an admin has sorted. A sent or failed row is left alone. */
export async function queueCallEmail(callId: string): Promise<void> {
  await execute(
    `INSERT INTO call_emails (call_id, recipient)
     SELECT r.id, CASE WHEN ${OUTREACH_CALL} THEN $3 ELSE $2 END FROM call_records r
      WHERE r.id = $1::uuid AND ((${CANDIDATE_CALL}) OR ${OUTREACH_CALL})
     ON CONFLICT (call_id, recipient) DO UPDATE SET state = 'pending', lease_until = NULL, error = NULL
      WHERE call_emails.state = 'cancelled'`,
    [callId, CALL_EMAIL_RECIPIENT, OUTREACH_EMAIL_RECIPIENT],
  );
}

/** Cancels an email that has not started sending. One already being sent cannot be stopped. */
export async function cancelCallEmail(callId: string): Promise<void> {
  await execute(
    `UPDATE call_emails SET state = 'cancelled', lease_until = NULL
      WHERE call_id = $1::uuid AND state = 'pending'`,
    [callId],
  );
}

/** Sends a failed email again, when an admin asks. False when nothing had failed. */
export async function resendCallEmail(callId: string): Promise<boolean> {
  const { rowCount } = await execute(
    `UPDATE call_emails SET state = 'pending', attempts = 0, lease_until = NULL, error = NULL
      WHERE call_id = $1::uuid AND state = 'failed'`, [callId]);
  return Boolean(rowCount);
}

interface ClaimedEmail { id: string; call_id: string; recipient: string; attempts: number }

async function recoverExpiredLeases() {
  await execute(
    `UPDATE call_emails SET
       state = CASE WHEN error = $1 OR attempts >= $2 THEN 'failed' ELSE 'pending' END,
       error = CASE WHEN error = $1 THEN 'Delivery outcome unknown; check the sent mailbox' ELSE 'Sender stopped before sending' END,
       lease_until = NULL
      WHERE state = 'sending' AND lease_until < now()`,
    [DISPATCHING, MAX_ATTEMPTS],
  );
}

function claimNext() {
  return queryOne<ClaimedEmail>(
    `UPDATE call_emails SET state = 'sending', attempts = attempts + 1, error = NULL,
       lease_until = now() + interval '5 minutes'
      WHERE state = 'pending' AND id = (
        SELECT e.id FROM call_emails e JOIN call_records r ON r.id = e.call_id
         WHERE e.state = 'pending' AND e.attempts < $1
           AND (e.lease_until IS NULL OR e.lease_until < now()) AND ${eligible("e.recipient")}
         ORDER BY e.created_at
         FOR UPDATE OF e SKIP LOCKED
         LIMIT 1)
     RETURNING id, call_id, recipient, attempts`,
    [MAX_ATTEMPTS],
  );
}

export const escapeHtml = (value: unknown) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** Minutes entries are jsonb; accept plain strings or objects carrying a text field. */
function itemText(item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    const text = o.text ?? o.point ?? o.decision ?? o.question ?? o.description;
    return typeof text === "string" ? text : JSON.stringify(item);
  }
  return String(item ?? "");
}

function htmlList(heading: string, items: unknown) {
  const rows = (Array.isArray(items) ? items : []).map(itemText).filter(Boolean);
  if (!rows.length) return "";
  return `<h3>${heading}</h3><ul>${rows.map((row) => `<li>${escapeHtml(row)}</li>`).join("")}</ul>`;
}

/** The call's day where the team works: an evening call is already the next day in UTC. */
export function callDay(value: string | Date | null) {
  return value ? new Date(value).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }) : "";
}

export const callLink = (callId: string) =>
  escapeHtml(`${(process.env.TALENTOS_BASE_URL || "https://talent.skarion.com").replace(/\/$/, "")}/calls/${callId}`);

function timestamp(ms: number) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

async function buildMessage(callId: string, recipient: string) {
  const call = await queryOne<{ title: string; started_at: string | Date | null; candidate_name: string | null; category: string | null }>(
    `SELECT r.title, r.started_at, r.category, c.name AS candidate_name FROM call_records r
       LEFT JOIN candidates c ON c.id = r.candidate_id WHERE r.id = $1::uuid`, [callId],
  );
  if (!call) throw new Error("Call not found");
  const minutes = await queryOne<{ overview: string; points: unknown; decisions: unknown; open_questions: unknown }>(
    "SELECT overview, points, decisions, open_questions FROM call_minutes WHERE call_id = $1::uuid", [callId],
  );
  const actions = await query<{ description: string; owner_text: string | null; due_text: string | null; state: string }>(
    `SELECT description, owner_text, due_text, state FROM call_action_items
      WHERE call_id = $1::uuid AND state <> 'dismissed' ORDER BY position`, [callId],
  );
  const segments = await query<{ start_ms: string | number; speaker: string; final_text: string | null; english_text: string | null; needs_review: boolean }>(
    `SELECT start_ms, speaker, final_text, english_text, needs_review FROM call_segments
      WHERE call_id = $1::uuid ORDER BY start_ms, segment_id`, [callId],
  );

  const date = callDay(call.started_at);
  const title = call.title.replace(/\s+/g, " ").trim();
  const category = isCallCategory(call.category) ? CATEGORY_LABELS[call.category] : null;
  const subject = `${category ? `${category} call` : "Call"} minutes: ${title.length > 60 ? `${title.slice(0, 57)}...` : title}${date ? ` (${date})` : ""}`;

  const actionRows = actions.map((a) => {
    const details = [a.owner_text && `Owner: ${a.owner_text}`, a.due_text && `Due: ${a.due_text}`, a.state === "proposed" && "not yet reviewed"]
      .filter(Boolean).join("; ");
    return details ? `${a.description} (${details})` : a.description;
  });
  const html = [
    `<h2>${escapeHtml(title)}</h2>`,
    `<p>${[call.candidate_name && `Candidate: ${escapeHtml(call.candidate_name)}`, category && `Category: ${category}`, date && escapeHtml(date),
      `<a href="${callLink(callId)}">Open the recording in TalentOS</a>`].filter(Boolean).join("<br>")}</p>`,
    minutes?.overview ? `<p>${escapeHtml(minutes.overview)}</p>` : "",
    htmlList("Minutes", minutes?.points),
    htmlList("Decisions", minutes?.decisions),
    htmlList("Open questions", minutes?.open_questions),
    htmlList("Action items", actionRows) || "<h3>Action items</h3><p>None.</p>",
    "<p>The transcript is attached. The minutes and action items were written by AI from it, so check anything important against the recording.</p>",
  ].join("");

  const transcript = segments.map((s) => {
    const line = `[${timestamp(Number(s.start_ms))}] ${s.speaker}: ${s.final_text ?? ""}${s.needs_review ? " [unclear, check the recording]" : ""}`;
    return s.english_text && s.english_text !== s.final_text ? `${line}\n    English: ${s.english_text}` : line;
  }).join("\n");

  return {
    to: recipient,
    subject,
    html,
    attachments: [{
      name: "transcript.txt",
      contentType: "text/plain; charset=utf-8",
      contentBytes: Buffer.from(transcript, "utf-8").toString("base64"),
    }],
  };
}

/** True only when Microsoft Graph certainly did not accept the message. */
export function definitelyNotSent(error: string) {
  return /^Microsoft Graph token request failed/.test(error) || /^Microsoft Graph sendMail error \((4\d\d|503)\)/.test(error);
}

/** Records a failure known not to have delivered: retry later, or give up after the last attempt. */
async function retryLater(row: ClaimedEmail, error: string) {
  await execute(
    `UPDATE call_emails SET state = $2, error = $3,
       lease_until = CASE WHEN $2 = 'pending' THEN now() + interval '5 minutes' ELSE NULL END
      WHERE id = $1::uuid AND state = 'sending'`,
    [row.id, row.attempts >= MAX_ATTEMPTS ? "failed" : "pending", error.slice(0, 500)],
  );
}

async function deliver(row: ClaimedEmail): Promise<"sent" | "failed" | "deferred"> {
  let message: Awaited<ReturnType<typeof buildMessage>>;
  try {
    message = await buildMessage(row.call_id, row.recipient);
  } catch (err: any) {
    await retryLater(row, `Could not build the email: ${err?.message ?? "unknown error"}`);
    return "failed";
  }

  // Re-check the call as late as possible, in the same statement that commits to sending.
  const go = await queryOne(
    `UPDATE call_emails e SET error = $2 FROM call_records r
      WHERE e.id = $1::uuid AND e.state = 'sending' AND r.id = e.call_id AND ${eligible("e.recipient")}
     RETURNING e.id`,
    [row.id, DISPATCHING],
  );
  if (!go) {
    await execute(
      `UPDATE call_emails SET state = 'pending', attempts = attempts - 1, lease_until = NULL
        WHERE id = $1::uuid AND state = 'sending'`,
      [row.id],
    );
    return "deferred";
  }

  const result = await sendGraphMail(message);
  if (result.success) {
    await execute(
      "UPDATE call_emails SET state = 'sent', sent_at = now(), error = NULL, lease_until = NULL WHERE id = $1::uuid",
      [row.id],
    );
    return "sent";
  }
  const error = result.error ?? "Unknown send error";
  if (definitelyNotSent(error)) {
    await retryLater(row, error);
  } else {
    await execute(
      "UPDATE call_emails SET state = 'failed', error = $2, lease_until = NULL WHERE id = $1::uuid AND state = 'sending'",
      [row.id, `Delivery outcome unknown; check the sent mailbox. ${error}`.slice(0, 500)],
    );
  }
  return "failed";
}

export async function sendPendingCallEmails() {
  const summary = { enabled: process.env.CALL_EMAIL_ENABLED === "true", sent: 0, failed: 0, deferred: 0 };
  if (!summary.enabled) return summary;
  if (!isGraphMailConfigured()) throw new Error("Microsoft Graph mail is not configured");

  await recoverExpiredLeases();
  for (let i = 0; i < BATCH_SIZE; i++) {
    const row = await claimNext();
    if (!row) break;
    summary[await deliver(row)]++;
  }
  // Approvals whose email was rejected, or made while email was off. Only recent ones, so none is retried for ever.
  const unsent = await query<{ id: string }>(
    `SELECT id FROM call_access_requests WHERE state = 'approved' AND emailed_at IS NULL
       AND decided_at > now() - interval '1 day' ORDER BY decided_at LIMIT $1`, [BATCH_SIZE]);
  for (const request of unsent) {
    const result = await sendCallAccessEmail(request.id);
    if (result.sent) summary.sent++;
    else if (result.error) summary.failed++;
  }
  return summary;
}

/**
 * Tells a person their access request was approved: a link and the call date, nothing about the call itself.
 * emailed_at is claimed before sending, so a request is never emailed twice. It is cleared again only when
 * Microsoft Graph certainly did not accept the message, so that calling this again can retry.
 */
export async function sendCallAccessEmail(requestId: string): Promise<{ sent: boolean; error?: string }> {
  if (process.env.CALL_EMAIL_ENABLED !== "true") return { sent: false };
  if (!isGraphMailConfigured()) return { sent: false, error: "Microsoft Graph mail is not configured" };

  const request = await queryOne<{ call_id: string; email: string; started_at: string | Date | null }>(
    `UPDATE call_access_requests q SET emailed_at = now()
       FROM profiles p, call_records r
      WHERE q.id = $1::uuid AND q.state = 'approved' AND q.emailed_at IS NULL
        AND p.user_id = q.user_id AND p.is_active AND p.email <> '' AND r.id = q.call_id
     RETURNING q.call_id, p.email, r.started_at`,
    [requestId],
  );
  if (!request) return { sent: false };

  const link = callLink(request.call_id);
  const date = callDay(request.started_at);
  const result = await sendGraphMail({
    to: request.email,
    subject: "Your call recording access was approved",
    html: `<p>Your request to open the call recording${date ? ` from ${escapeHtml(date)}` : ""} was approved.</p>`
      + `<p><a href="${link}">${link}</a></p>`,
  });
  if (result.success) return { sent: true };

  const error = result.error ?? "Unknown send error";
  if (definitelyNotSent(error)) {
    await execute("UPDATE call_access_requests SET emailed_at = NULL WHERE id = $1::uuid", [requestId]);
    return { sent: false, error };
  }
  return { sent: false, error: `Delivery outcome unknown; check the sent mailbox. ${error}` };
}
