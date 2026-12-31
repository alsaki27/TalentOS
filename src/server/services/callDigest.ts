// At the end of the day, emails every admin the calls still waiting to be matched or
// categorised, because nothing else tells them. Nothing waiting, no email.
// Sent only when CALL_EMAIL_ENABLED=true, and at most once per admin and day.
import { isCallAdmin } from "@/lib/calls/access";
import { isGraphMailConfigured, sendGraphMail } from "@/lib/msGraphMail";
import { callDay, callLink, definitelyNotSent, escapeHtml } from "@/server/services/callEmail";
import { execute, query, queryOne } from "@/server/db/neon";

/** The hour it goes out, US Eastern, 24 hour clock. Change this to move it. */
export const CALL_DIGEST_HOUR_ET = 18;
const MAX_ATTEMPTS = 3;
const LISTED = 50;

// The same calls as the "Needs matching" list in TalentOS, once their upload has finished.
const WAITING = "(r.match_state <> 'confirmed' OR r.candidate_id IS NULL) AND r.kind <> 'internal' AND r.processing_state <> 'receiving'";

/** The day and hour in US Eastern time. */
export function easternTime(now: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

interface Waiting { id: string; title: string; started_at: string | Date | null; total: number }

function buildMessage(calls: Waiting[]) {
  const total = calls[0].total;
  const subject = total === 1 ? "1 call is waiting to be matched" : `${total} calls are waiting to be matched`;
  const rows = calls.map((c) =>
    `<li><a href="${callLink(c.id)}">${escapeHtml(c.title.replace(/\s+/g, " ").trim())}</a>${c.started_at ? `, ${escapeHtml(callDay(c.started_at))}` : ""}</li>`);
  const html = `<p>${subject}. Open each one in TalentOS and match it to a candidate, or choose a category.</p>`
    + `<ul>${rows.join("")}</ul>`
    + (total > calls.length ? `<p>And ${total - calls.length} more.</p>` : "")
    + `<p><a href="${callLink("").replace(/\/$/, "")}">Open all calls</a></p>`;
  return { subject, html };
}

export async function sendCallDigest(now = new Date()) {
  const summary = { sent: 0, failed: 0 };
  if (process.env.CALL_EMAIL_ENABLED !== "true") return summary;
  const { day, hour } = easternTime(now);
  if (hour !== CALL_DIGEST_HOUR_ET) return summary;
  if (!isGraphMailConfigured()) throw new Error("Microsoft Graph mail is not configured");

  const calls = await query<Waiting>(
    `SELECT r.id, r.title, r.started_at, count(*) OVER ()::int AS total FROM call_records r
      WHERE ${WAITING} ORDER BY r.started_at DESC NULLS LAST, r.id LIMIT ${LISTED}`);
  if (!calls.length) return summary;
  const message = buildMessage(calls);

  const profiles = await query<{ email: string; role: string; role_variant: string | null; user_id: string }>(
    `SELECT user_id, email, role, role_variant FROM profiles WHERE is_active AND email <> ''`);
  const admins = profiles.filter((p) => isCallAdmin({ userId: p.user_id, role: p.role, roleVariant: p.role_variant }));

  for (const { email } of admins) {
    // The row is claimed before sending, so a crash or a second tick never sends it twice.
    const claim = await queryOne(
      `INSERT INTO call_digests (day, recipient) VALUES ($1::date, $2)
       ON CONFLICT (day, recipient) DO UPDATE SET state = 'sending', attempts = call_digests.attempts + 1, updated_at = now()
         WHERE call_digests.state = 'retry' AND call_digests.updated_at < now() - interval '5 minutes'
       RETURNING recipient`, [day, email]);
    if (!claim) continue;
    const result = await sendGraphMail({ to: email, ...message });
    const error = result.success ? null : result.error ?? "Unknown send error";
    // Only a certain rejection is tried again.
    await execute(
      `UPDATE call_digests SET state = CASE WHEN $3::text IS NULL THEN 'sent'
                                            WHEN $4::boolean AND attempts < $5 THEN 'retry' ELSE 'failed' END,
              error = $3, updated_at = now()
        WHERE day = $1::date AND recipient = $2`,
      [day, email, error?.slice(0, 500) ?? null, error !== null && definitelyNotSent(error), MAX_ATTEMPTS]);
    summary[result.success ? "sent" : "failed"]++;
  }
  return summary;
}
