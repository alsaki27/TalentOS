import { labProfileEnabled } from "./labControlSql";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { aiApplyStaffHandoff, canTakeOverAiWorkerBlock } from "@/lib/aiApplyStaffHandoff";
import { query, queryOne, sql } from "@/server/db/neon";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { refreshAutomationSnapshot } from "./automationControls";
import { scopedQuestionsEnabled, answerEvidenceSql, browserGrantRetrySql, currentAiBlockSql, possibleAnsweredStopSql, preapprovedContactSql, reportedAnswerApprovalSql } from "./aiApplyRecoveryEvidence";
import { routeAiApplyTicket } from "./aiApplyRoutingService";
import { isAiRunAnswerSetReady } from "./aiApplyTicketAnswers";
import { configuredEmployerPolicies, currentBrowserPolicySql, linkedInBrowserEnabled } from "./browserWorkerEmployerPolicy";
import { answerResumeOnly, BrowserWorkerQueueError, browserQueueSnapshotSql, pcCompletingAiSubmissionSql, isAtsPreparationOnly, preparationScope, registeredAtsPreparationOrigins, registeredBrowserOrigins, workerHash } from "./browserWorkerQueueService";

type Block = { application_id: string; candidate_id: string; job_id: string; worker_id: string | null; status: string; reason: string; run_id: string; requester: string };
type StaffAction = 'take_over' | 'sign_in_completed' | 'prerequisite_completed';
const conflict = () => new BrowserWorkerQueueError(409, 'This action is unavailable on the current ticket. Refresh its activity.');

async function resume(block: Block, actor: string, answerEvidence?: string, eventActorType: "ae" | "system" = "ae", atsOrigins?: readonly string[]) {
  return routeAiApplyTicket(block.application_id, actor, 'resume:' + block.run_id, block.worker_id, false,
    block.reason === 'linkedin_submit_worker_unavailable', {runId:block.run_id, reason:block.reason, answerEvidence}, undefined, eventActorType, atsOrigins);
}

export async function completeAiApplyHandoff(runId: string, actor: string, action: StaffAction) {
  const block = await queryOne<Block>(`SELECT * FROM (${currentAiBlockSql()} AND a.id IN (
    SELECT application_id FROM browser_worker_queue_jobs WHERE id=$1 AND queue_lane='ai_apply'
    UNION ALL SELECT application_id FROM browser_worker_queue_routing_events WHERE id=$1)) b WHERE run_id=$1`, [runId]);
  if (!block) throw conflict();
  const kind = aiApplyStaffHandoff(block.reason);
  if (action === 'take_over') {
    if (!kind && (!block.worker_id || !canTakeOverAiWorkerBlock(block.status,block.reason))) throw conflict();
    const connection = sql();
    const [, changed] = await connection.transaction<{id:string}[]>([
      connection.query('SELECT id FROM applications WHERE id=$1 FOR UPDATE', [block.application_id]),
      connection.query(`WITH held AS (${currentAiBlockSql()} AND a.id=$1), owned AS (
        UPDATE applications a SET assigned_to_user_id=p.user_id,assigned_to=p.display_name
        FROM held b,profiles p WHERE a.id=b.application_id AND b.run_id=$2 AND b.reason=$3 AND p.user_id=$4 AND p.is_active
          AND b.candidate_id=$5 AND b.job_id=$6
          AND (b.worker_id IS NULL OR EXISTS(SELECT FROM browser_worker_queue_jobs q WHERE q.id=b.run_id AND q.status IN ('needs_human','failed')))
          AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
          AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND q.status IN ('queued','leased','parked','submission_unknown'))
        RETURNING a.id
      ), handoff AS (
        INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason)
        SELECT id,$4,'manual_takeover' FROM owned
        ON CONFLICT(application_id) DO UPDATE SET requested_by=EXCLUDED.requested_by,reason=EXCLUDED.reason,created_at=EXCLUDED.created_at
        RETURNING application_id,requested_by,reason,created_at
      ) INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
        SELECT application_id,requested_by,'manual:'||$2::uuid::text,reason,created_at FROM handoff RETURNING id`,
      [block.application_id, runId, block.reason, actor, block.candidate_id, block.job_id]),
    ]);
    if (!changed.length) throw conflict();
    return {status:'manual_takeover' as const, requestId:null};
  }
  if (!(action === 'sign_in_completed' && kind === 'sign_in' || action === 'prerequisite_completed' && kind === 'prerequisite')) throw conflict();
  if (['chrome_window_not_ready','resume_not_verified'].includes(block.reason) && !block.worker_id) throw conflict();
  const result = await resume(block, actor);
  if (result.reason === "approved_pdf_unavailable" && result.error) throw new BrowserWorkerQueueError(409, result.error);
  if (result.status !== 'queued' || !result.requestId) throw conflict();
  return {status:'queued' as const, requestId:result.requestId};
}

// Resolve the exact reported questions against current candidate facts. A scoped
// follow-up can also repair a missed contact. The posting and proof are checked again
// under the same application lock that protects staff takeover and submission reservation.
type AnswerTarget = { applicationId: string; runId: string };
export async function resumeAnsweredAiRuns(candidateId: string, workerId?: string, actor?: string, atsOrigins?: string[], target?: AnswerTarget, scope?: string[], repairMissedContact = false) {
  if ((!workerId && !target) || !isAiApplyQueueEnabled()) return false;
  await refreshAutomationSnapshot();
  if (aiApplyEnrollmentSql('a') === 'FALSE') return false;
  const contact = repairMissedContact && scope && workerId && atsOrigins && !target ? preapprovedContactSql("reported") : "FALSE";
  const blocks = await query<Block & {evidence:string; missed_contact:boolean}>(`SELECT b.*,${answerEvidenceSql('b.candidate_id')} AS evidence,
    ${contact} AS missed_contact
    FROM (${currentAiBlockSql()} AND a.candidate_id=$1 AND ${aiApplyEnrollmentSql('a')}) b
    JOIN browser_worker_queue_jobs reported ON reported.id=b.run_id
    WHERE b.reason IN ('missing_required_answers','missing_verified_contact') AND ($2::uuid IS NULL OR b.worker_id=$2)
      AND ($3::uuid IS NULL OR (b.application_id=$3 AND b.run_id=$4::uuid)
        ${target && scopedQuestionsEnabled() ? "OR "+reportedAnswerApprovalSql("reported",true) : ""})
      ${scope ? `AND b.application_id=ANY($${atsOrigins ? 6 : 5}::uuid[])` : ""}
      ${atsOrigins ? "AND reported.queue_lane='ai_apply' AND reported.browser_policy->>'kind'='ats_preparation' AND reported.browser_policy->>'origin'=ANY($5::text[])" : ""}
      AND jsonb_array_length(coalesce(reported.result->'missingQuestions','[]'))>0
      AND (${reportedAnswerApprovalSql("reported")} OR ${contact})
    ORDER BY missed_contact ASC,reported.completed_at,b.run_id`,[candidateId,workerId ?? null,target?.applicationId ?? null,target?.runId ?? null,...(atsOrigins ? [atsOrigins] : []),...(scope ? [scope] : [])]);
  let queued = false;
  for (const block of blocks) {
    if (!await isAiRunAnswerSetReady(block.application_id,block.run_id,block.missed_contact === true)) continue;
    const result = await resume(block, actor ?? block.requester, block.evidence, actor ? "ae" : "system", atsOrigins);
    queued ||= result.status === 'queued';
    if (queued && workerId) break;
  }
  return queued;
}

export async function afterAiAnswerApproval(candidateId: string, actor: string, target: AnswerTarget) {
  try { await resumeAnsweredAiRuns(candidateId,undefined,actor,undefined,target); }
  catch { console.error('[AI Apply] Answer recovery deferred until the registered PC next checks for work.'); }
}

async function recoverExpiredBrowserGrant(request: Request, input: unknown) {
  const origins = registeredBrowserOrigins(input);
  const sites = configuredEmployerPolicies();
  if (!origins.length || (!sites.length && !linkedInBrowserEnabled())) return false;
  const profiles = (input as {profiles: {candidateId:string;profileVersion:string}[]}).profiles;
  const blocks = await query<Block & {profile_version:string}>(`WITH advertised AS (
      SELECT * FROM jsonb_to_recordset($2::jsonb) AS p("candidateId" uuid,"profileVersion" text))
    SELECT b.*,q.profile_version FROM browser_worker_queue_workers w JOIN browser_worker_queue_jobs q ON q.worker_id=w.id
    JOIN advertised p ON p."candidateId"=q.candidate_id AND p."profileVersion"=q.profile_version
    JOIN profiles actor ON actor.user_id=q.requested_by AND actor.is_active
    JOIN LATERAL (${currentAiBlockSql()} AND a.id=q.application_id) b ON b.run_id=q.id
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      AND NOT ${pcCompletingAiSubmissionSql} AND q.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","q.candidate_id")}
      AND q.browser_policy->>'origin'=ANY($3::text[]) AND q.browser_policy->>'origin'=ANY(w.browser_submission_origins)
      AND ${browserGrantRetrySql("q", "b.reason")}
      AND EXISTS (SELECT FROM applications a ${browserQueueSnapshotSql.sourceJoins} WHERE a.id=q.application_id
        AND ${browserQueueSnapshotSql.ready} AND ${currentBrowserPolicySql("$4")}
        AND (${browserQueueSnapshotSql.dialogHeading})=q.expected_dialog_heading
        AND x.id=q.export_id AND v.id=q.resume_version_id AND ${browserQueueSnapshotSql.resumeVersion}=q.resume_revision
        AND x.content_sha256=q.content_sha256 AND x.file_size_bytes=q.byte_length)
    ORDER BY q.lease_expires_at,q.id LIMIT 16`, [workerHash(request),JSON.stringify(profiles),origins,JSON.stringify(sites)]);
  for (const block of blocks) {
    // Routing repeats the checks and retry budget under the application lock.
    const result = await routeAiApplyTicket(block.application_id,block.requester,'grant-retry:'+block.run_id,block.worker_id,
      false,false,{runId:block.run_id,reason:block.reason,grantProfileVersion:block.profile_version}, undefined, "system");
    if (result.status === 'queued') return true;
  }
  return false;
}

export async function recoverAnswersForPollingPc(request: Request, input: unknown) {
  if (!isAiApplyQueueEnabled() || aiApplyEnrollmentSql('a') === 'FALSE') return false;
  const atsOnly = isAtsPreparationOnly(input);
  const atsOrigins = atsOnly ? registeredAtsPreparationOrigins(input) : undefined;
  const scope = preparationScope(request,input) ?? undefined;
  const repairMissedContact = !!scope && answerResumeOnly(request);
  const workers = await query<{id:string; candidate_id:string}>(`SELECT w.id,q.candidate_id
    FROM browser_worker_queue_workers w JOIN browser_worker_queue_jobs q ON q.worker_id=w.id
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      AND q.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","q.candidate_id")} AND ${possibleAnsweredStopSql(repairMissedContact)}
      ${atsOnly ? "AND q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'origin'=ANY($2::text[])" : ""}
      ${scope ? "AND q.application_id=ANY($3::uuid[])" : ""}
    GROUP BY w.id,q.candidate_id ORDER BY min(q.completed_at),q.candidate_id`, [workerHash(request),...(atsOnly ? [atsOrigins] : []),...(scope ? [scope] : [])]);
  for (const worker of workers) {
    if (await resumeAnsweredAiRuns(worker.candidate_id, worker.id, undefined, atsOrigins, undefined, scope, repairMissedContact)) return true;
  }
  return false;
}

export async function recoverForPollingPc(request: Request, input: unknown) {
  if (!isAiApplyQueueEnabled() || aiApplyEnrollmentSql('a') === 'FALSE') return false;
  if (await recoverAnswersForPollingPc(request, input)) return true;
  const atsOnly = isAtsPreparationOnly(input);
  const atsOrigins = atsOnly ? registeredAtsPreparationOrigins(input) : undefined;
  // The claim handler has already authenticated the PC and validated its advertised profile versions.
  // Repeated heartbeats with the same profile or PDF provide no new evidence.
  const profiles = (input as {profiles: {candidateId:string;profileVersion:string}[]}).profiles;
  const changed = await query<Block>(`WITH advertised AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS p("candidateId" uuid,"profileVersion" text))
    SELECT b.* FROM browser_worker_queue_workers w JOIN browser_worker_queue_jobs q ON q.worker_id=w.id
    JOIN advertised p ON p."candidateId"=q.candidate_id
    JOIN LATERAL (${currentAiBlockSql()} AND a.id=q.application_id) b ON b.run_id=q.id
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      AND q.queue_lane='ai_apply' AND q.status IN ('needs_human','failed') AND q.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","q.candidate_id")}
      ${atsOnly ? "AND q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'origin'=ANY($3::text[])" : ""}
      AND ((q.result->>'reason' IN ('chrome_connection_required','chrome_profile_not_active','candidate_profile_busy')
        AND q.profile_version IS NOT NULL AND q.profile_version<>p."profileVersion") OR
        (q.result->>'reason'='approved_pdf_unavailable' AND EXISTS (SELECT FROM applications a ${browserQueueSnapshotSql.sourceJoins}
          WHERE a.id=q.application_id AND ${browserQueueSnapshotSql.ready} AND x.id<>q.export_id)))
    ORDER BY q.completed_at,q.id`,[workerHash(request),JSON.stringify(profiles),...(atsOnly ? [atsOrigins] : [])]);
  for (const block of changed) if ((await resume(block,block.requester,undefined,"system",atsOrigins)).status === 'queued') return true;
  return atsOnly ? false : recoverExpiredBrowserGrant(request,input);
}
