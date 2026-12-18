import { query, queryOne } from "@/server/db/neon";
import { portalKey } from "@/lib/employerAccountObservation";
import type { AccountTicketReviewInput } from "@/lib/employerAccountTicketReview";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { listRecoveryMailboxChoices } from "@/server/services/employerAccountRecoveryMailboxChoices";

type TicketSource = {
  candidate_id: string; job_url: string; source_candidate_id: string;
  portal_key: string; portal_origin: string; source_event_type: string; identity_matched: boolean;
};
type ReviewRow = {
  id: string; application_id: string; candidate_id: string; portal_key: string;
  portal_origin: string; review_state: string; source_observation_id: string;
  proof_id: string | null; reviewed_by: string; reviewed_at: string; idempotency_key: string;
};

const verifiedStates = ["access_verified", "challenge_cleared", "recovery_completed"];
// A recorded login email is only an observation. Identity comes from the
// candidate's own addresses or an explicitly approved, candidate-attested alias.
const loginIdentitySql = (candidate: string, observation: string) => `(
  ${observation}.login_email<>'' AND (
    lower(btrim(${observation}.login_email))=lower(btrim(coalesce(${candidate}.email,'')))
    OR lower(btrim(${observation}.login_email))=lower(btrim(coalesce(${candidate}.account_email,'')))
    OR EXISTS (SELECT 1 FROM candidate_application_facts f
       WHERE f.candidate_id=${candidate}.id AND f.job_id IS NULL
         AND f.section='Employer account' AND f.question_key='employer portal login email alias'
         AND f.value_kind='text' AND f.disposition='known'
         AND f.source_kind='candidate_attested' AND f.review_state='approved'
         AND (f.expires_at IS NULL OR f.expires_at>now())
         AND lower(btrim(f.answer_value #>> '{}'))=lower(btrim(${observation}.login_email))
         AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer
            WHERE newer.id=f.id AND newer.revision>f.revision)
    )
  ))`;

export async function readEmployerAccountTicketReviewContext(applicationId: string) {
  const ticket = await queryOne<{candidate_id:string;job_url:string}>(
    `SELECT a.candidate_id,q.job_url FROM applications a JOIN LATERAL (
       SELECT job_url FROM browser_worker_queue_jobs WHERE application_id=a.id AND queue_lane='ai_apply'
       ORDER BY created_at DESC,id DESC LIMIT 1) q ON true WHERE a.id=$1::uuid`, [applicationId]);
  const emptyCredential={status:"none" as const,loginEmail:null,source:null};
  if (!ticket) return { portal:null, observations:[], reviews:[], mailboxes:[],credential:emptyCredential };
  let url: URL;
  try { url = new URL(ticket.job_url); }
  catch { return { portal:null, observations:[], reviews:[], mailboxes:[],credential:emptyCredential }; }
  const key = portalKey(url);
  if (url.protocol !== "https:" || url.username || url.password || key.endsWith("/unmapped"))
    return { portal:null, observations:[], reviews:[], mailboxes:[],credential:emptyCredential };
  const [observations,reviews] = await Promise.all([
    query<{id:string;event_type:string;occurred_at:string;login_email:string;identity_matched:boolean}>(
      `SELECT e.id,e.event_type,e.occurred_at,e.login_email,
              ${loginIdentitySql("c","e")} AS identity_matched
         FROM candidate_employer_account_events e JOIN candidates c ON c.id=e.candidate_id
        WHERE e.candidate_id=$1::uuid AND e.portal_key=$2 AND e.portal_origin=$3
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 50`, [ticket.candidate_id,key,url.origin]),
    query<ReviewRow>(
      `SELECT * FROM candidate_employer_account_ticket_reviews
        WHERE application_id=$1::uuid AND portal_key=$2 AND portal_origin=$3
        ORDER BY reviewed_at DESC,id DESC LIMIT 100`, [applicationId,key,url.origin]),
  ]);
  const version=await queryOne<{state:"pending"|"confirmed"|"invalid"|"superseded";login_email:string;source:string}>(
    "SELECT state,login_email,source FROM candidate_employer_credential_versions WHERE candidate_id=$1::uuid AND portal_origin=$2 ORDER BY created_at DESC,id DESC LIMIT 1",
    [ticket.candidate_id,url.origin]);
  const legacy=version?null:await queryOne<{state:"pending"|"confirmed";login_email:string}>(
    "SELECT state,login_email FROM candidate_employer_credentials WHERE candidate_id=$1::uuid AND portal_origin=$2",
    [ticket.candidate_id,url.origin]);
  const mailboxes = await listRecoveryMailboxChoices(ticket.candidate_id,
    observations.filter(item => item.identity_matched &&
      ["signup_submitted","reset_submitted"].includes(item.event_type)).map(item => item.login_email));
  const state=version?.state ?? legacy?.state;
  return { portal:{origin:url.origin,key}, observations, reviews, mailboxes,
    credential:{status:state ?? "none",loginEmail:version?.login_email ?? legacy?.login_email ?? null,
      source:version?.source ?? (legacy?"worker_signup":null)} };
}
/** Observations establish provenance only. The staff review and a same-ticket image establish an attested outcome. */
export async function recordEmployerAccountTicketReview(
  applicationId: string, actorId: string, input: AccountTicketReviewInput,
): Promise<ReviewRow> {
  const source = await queryOne<TicketSource>(
    `SELECT a.candidate_id,q.job_url,e.candidate_id AS source_candidate_id,
            e.portal_key,e.portal_origin,e.event_type AS source_event_type,
            ${loginIdentitySql("c","e")} AS identity_matched
       FROM applications a
       JOIN candidates c ON c.id=a.candidate_id
       JOIN LATERAL (
         SELECT job_url FROM browser_worker_queue_jobs
          WHERE application_id=a.id AND queue_lane='ai_apply'
          ORDER BY created_at DESC,id DESC LIMIT 1
       ) q ON true
       JOIN candidate_employer_account_events e ON e.id=$2::uuid
      WHERE a.id=$1::uuid`, [applicationId, input.sourceObservationId]);
  if (!source || source.candidate_id !== source.source_candidate_id)
    throw new BrowserWorkerQueueError(409, "This account observation does not belong to the ticket candidate.");
  let jobUrl: URL;
  try { jobUrl = new URL(source.job_url); }
  catch { throw new BrowserWorkerQueueError(409, "The ticket has no valid employer portal URL."); }
  if (jobUrl.protocol !== "https:" || jobUrl.username || jobUrl.password ||
      jobUrl.origin !== source.portal_origin || portalKey(jobUrl) !== source.portal_key ||
      source.portal_key.endsWith("/unmapped"))
    throw new BrowserWorkerQueueError(409, "The observation does not match the pinned employer portal.");
  if (input.state === "challenge_required" && source.source_event_type !== "challenge_page")
    throw new BrowserWorkerQueueError(409, "A challenge review requires a challenge observation.");
  if (input.state === "recovery_requested" && !["reset_page", "reset_submitted"].includes(source.source_event_type))
    throw new BrowserWorkerQueueError(409, "A recovery review requires a reset observation.");
  if (verifiedStates.includes(input.state) && !source.identity_matched)
    throw new BrowserWorkerQueueError(409, "The observed login email is not a verified candidate address or approved alias.");

  const row = await queryOne<ReviewRow>(
    `INSERT INTO candidate_employer_account_ticket_reviews
       (application_id,candidate_id,portal_key,portal_origin,review_state,
        source_observation_id,proof_id,reviewed_by,idempotency_key)
     SELECT a.id,a.candidate_id,e.portal_key,e.portal_origin,$4,
            e.id,$5::uuid,$6::uuid,$7::uuid
       FROM applications a
       JOIN LATERAL (
         SELECT job_url FROM browser_worker_queue_jobs
          WHERE application_id=a.id AND queue_lane='ai_apply'
          ORDER BY created_at DESC,id DESC LIMIT 1
       ) q ON true
       JOIN candidate_employer_account_events e
         ON e.id=$2::uuid AND e.candidate_id=a.candidate_id
       JOIN candidates c ON c.id=a.candidate_id
       JOIN profiles p ON p.user_id=$6::uuid AND p.is_active
      WHERE a.id=$1::uuid AND q.job_url=$3
        AND e.portal_key=$8 AND e.portal_origin=$9
        AND ($4 NOT IN ('access_verified','challenge_cleared','recovery_completed')
             OR ${loginIdentitySql("c","e")})
        AND ($5::uuid IS NULL OR EXISTS (
          SELECT 1 FROM application_proofs proof
           WHERE proof.id=$5::uuid AND proof.application_id=a.id
             AND proof.file_type IN ('image/png','image/jpeg','image/webp')
             AND proof.uploaded_at >= now()-interval '1 day'
        ))
     ON CONFLICT (application_id,idempotency_key) DO NOTHING
     RETURNING *`,
    [applicationId,input.sourceObservationId,source.job_url,input.state,input.proofId,actorId,
      input.idempotencyKey,source.portal_key,source.portal_origin]);
  if (row) return row;
  const existing = await queryOne<ReviewRow>(
    `SELECT * FROM candidate_employer_account_ticket_reviews
      WHERE application_id=$1::uuid AND idempotency_key=$2::uuid`,
    [applicationId,input.idempotencyKey]);
  if (existing && existing.review_state === input.state &&
      existing.source_observation_id === input.sourceObservationId &&
      existing.proof_id === input.proofId && existing.reviewed_by === actorId) return existing;
  throw new BrowserWorkerQueueError(409, "Account review changed or its proof is missing, stale, or invalid.");
}
