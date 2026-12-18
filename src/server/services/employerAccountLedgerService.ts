import { query, queryOne } from "@/server/db/neon";
import type { EmployerAccountObservation } from "@/lib/employerAccountObservation";

const availableCandidate = "c.status='active' AND COALESCE(c.pipeline_stage,'not_started') NOT IN ('paused','placed','dropped')";

/** One SQL statement makes event capture and the current ledger state atomic. */
export async function saveEmployerAccountObservation(
  event: EmployerAccountObservation, actorId: string, keyId: string,
) {
  return queryOne<{ id: string; state: string }>(
    `WITH authorized AS (
       SELECT c.id FROM candidates c
       JOIN extension_api_keys k ON k.id=$11::uuid
       JOIN profiles p ON p.user_id=k.owner_user_id
       WHERE c.id=$2::uuid AND ${availableCandidate}
         AND k.revoked_at IS NULL AND k.owner_user_id=$12::uuid AND p.is_active
         AND (k.candidate_id IS NULL OR k.candidate_id=c.id)
         AND 'extension:submission-records:write'=ANY(k.scopes)
     ), observed AS (
       INSERT INTO candidate_employer_account_events
         (event_id,candidate_id,instance_id,recorded_by,extension_key_id,
          portal_key,portal_origin,page_url,login_email,event_type,
          password_field_seen,occurred_at,content_hash)
       SELECT $1::uuid,a.id,$3::uuid,$12::uuid,$11::uuid,
              $4,$5,$6,$7,$8,$9,$10::timestamptz,$13
       FROM authorized a
       ON CONFLICT (instance_id,event_id) DO UPDATE
         SET content_hash=candidate_employer_account_events.content_hash
         WHERE candidate_employer_account_events.content_hash=EXCLUDED.content_hash
       RETURNING candidate_id,portal_key,portal_origin,page_url,login_email,
                 event_type,password_field_seen,occurred_at,event_id
     ), ledger AS (
       INSERT INTO candidate_employer_accounts
         (candidate_id,portal_key,portal_origin,login_email,state,password_field_seen,
          last_event_id,last_event_at,last_page_url,created_by)
       SELECT candidate_id,portal_key,portal_origin,login_email,event_type,
              password_field_seen,event_id,occurred_at,page_url,$12::uuid
       FROM observed
       ON CONFLICT (candidate_id,portal_key) DO UPDATE SET
         login_email=CASE WHEN EXCLUDED.last_event_at>=candidate_employer_accounts.last_event_at AND EXCLUDED.login_email<>''
                          THEN EXCLUDED.login_email ELSE candidate_employer_accounts.login_email END,
         state=CASE WHEN EXCLUDED.last_event_at>=candidate_employer_accounts.last_event_at
                    THEN EXCLUDED.state ELSE candidate_employer_accounts.state END,
         password_field_seen=candidate_employer_accounts.password_field_seen OR EXCLUDED.password_field_seen,
         last_event_id=CASE WHEN EXCLUDED.last_event_at>=candidate_employer_accounts.last_event_at
                            THEN EXCLUDED.last_event_id ELSE candidate_employer_accounts.last_event_id END,
         last_event_at=GREATEST(candidate_employer_accounts.last_event_at,EXCLUDED.last_event_at),
         last_page_url=CASE WHEN EXCLUDED.last_event_at>=candidate_employer_accounts.last_event_at
                            THEN EXCLUDED.last_page_url ELSE candidate_employer_accounts.last_page_url END,
         updated_at=now()
       RETURNING id,state
     )
     SELECT id,state FROM ledger`,
    [event.id,event.candidateId,event.instanceId,event.portalKey,event.portalOrigin,
      event.pageUrl,event.loginEmail,event.eventType,event.passwordFieldSeen,
      event.occurredAt,keyId,actorId,event.contentHash],
  );
}

export async function listEmployerAccounts(candidateId: string, actorId: string, keyId: string) {
  return query<{ id: string; portal_origin: string; portal_key: string; login_email: string;
    state: string; password_field_seen: boolean; last_event_at: string }>(
    `SELECT a.id,a.portal_origin,a.portal_key,a.login_email,a.state,
            a.password_field_seen,a.last_event_at
       FROM candidate_employer_accounts a
       JOIN candidates c ON c.id=a.candidate_id
       JOIN extension_api_keys k ON k.id=$3::uuid
       JOIN profiles p ON p.user_id=k.owner_user_id
      WHERE a.candidate_id=$1::uuid AND ${availableCandidate}
        AND k.revoked_at IS NULL AND k.owner_user_id=$2::uuid AND p.is_active
        AND (k.candidate_id IS NULL OR k.candidate_id=a.candidate_id)
        AND 'extension:submission-records:write'=ANY(k.scopes)
      ORDER BY a.last_event_at DESC LIMIT 50`, [candidateId,actorId,keyId]);
}
