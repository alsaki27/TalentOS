import { query } from "@/server/db/neon";
import { configuredSharedGmailEmail } from "@/server/runtimeConfig";

export interface RecoveryMailboxChoice { id: string; email: string }

/** Only the ticket candidate's active mailbox or the configured shared mailbox. */
export async function listRecoveryMailboxChoices(candidateId: string, observedLoginEmails: string[]): Promise<RecoveryMailboxChoice[]> {
  const recipients = [...new Set(observedLoginEmails.map(value => value.trim().toLowerCase()).filter(value =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))].slice(0, 8);
  if (!recipients.length) return [];
  let sharedEmail = "";
  try { sharedEmail = configuredSharedGmailEmail(); } catch { /* Candidate mailboxes remain available. */ }
  const rows = await query<RecoveryMailboxChoice>(
    `SELECT ia.id,lower(ia.email) AS email FROM integration_accounts ia
       JOIN candidates c ON c.id=$1::uuid
      WHERE ia.provider='gmail' AND ia.status='active' AND ia.email IS NOT NULL
        AND lower(ia.email)=ANY($3::text[])
        AND ((ia.owner_type='candidate' AND ia.candidate_id=c.id AND NOT c.email_sync_paused)
          OR (ia.owner_type='shared_application_mailbox' AND ia.candidate_id IS NULL
              AND $2::text<>'' AND lower(ia.email)=$2::text))
      ORDER BY CASE WHEN ia.owner_type='candidate' THEN 0 ELSE 1 END,ia.id
      LIMIT 8`, [candidateId, sharedEmail, recipients]);
  return rows.filter(row => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.id) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)).map(row => ({ id: row.id, email: row.email }));
}
