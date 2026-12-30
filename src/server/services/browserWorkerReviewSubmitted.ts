import { applicationAutomation } from "@/lib/applicationAutomation";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { sql } from "@/server/db/neon";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { aiApplyManualTakeoverSql } from "@/server/repositories/aiApplyQueueProjection";
import { buildAppliedApplicationUpdates } from "./applicationAppliedStage";
import { BrowserWorkerQueueError, queueObject, queueUuid, workerHash } from "./browserWorkerQueueService";

const ACTOR = "AI Apply worker";
const NOTE = "The worker saw the employer's confirmation page in the reviewed tab after staff submitted it.";
const POSTING = "([a-z0-9][a-z0-9._%-]*)";
const UUID = "([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})";

// Each board shows its confirmation at an address made from the posting's own
// organization and ID. The same posting key must come out of both addresses.
const BOARDS = [
  { hosts: ["boards.greenhouse.io", "job-boards.greenhouse.io"], posting: new RegExp(`^/${POSTING}/jobs/(\\d+)/?$`, "i"),
    confirmation: new RegExp(`^/${POSTING}/jobs/(\\d+)/confirmation/?$`, "i") },
  { hosts: ["job-boards.eu.greenhouse.io"], posting: new RegExp(`^/${POSTING}/jobs/(\\d+)/?$`, "i"),
    confirmation: new RegExp(`^/${POSTING}/jobs/(\\d+)/confirmation/?$`, "i") },
  // LinkedIn shows the submission notice on the exact job posting page after the AE submits.
  { hosts: ["www.linkedin.com"], posting: /^\/(jobs)\/view\/(\d+)\/?$/, confirmation: /^\/(jobs)\/view\/(\d+)\/?$/ },
  ...["jobs.lever.co", "jobs.eu.lever.co"].map(host => ({ hosts: [host],
    posting: new RegExp(`^/${POSTING}/${UUID}(?:/apply)?/?$`, "i"), confirmation: new RegExp(`^/${POSTING}/${UUID}/thanks/?$`, "i") })),
  // Ashby replaces the form in place, so its address does not change.
  { hosts: ["jobs.ashbyhq.com"], posting: new RegExp(`^/${POSTING}/${UUID}(?:/application)?/?$`, "i"),
    confirmation: new RegExp(`^/${POSTING}/${UUID}(?:/application)?/?$`, "i") },
];

export function confirmsPosting(jobUrl: string, confirmationUrl: string): boolean {
  const parse = (value: string) => { try { return new URL(value); } catch { return null; } };
  const job = parse(jobUrl), page = parse(confirmationUrl);
  if (!job || !page || [job, page].some(url => url.protocol !== "https:" || url.port || url.username || url.password)) return false;
  const board = BOARDS.find(entry => entry.hosts.includes(job.hostname) && entry.hosts.includes(page.hostname));
  const key = (path: RegExpExecArray | null) => path && `${path[1]}/${path[2]}`.toLowerCase();
  const expected = board && key(board.posting.exec(job.pathname));
  return !!expected && expected === key(board!.confirmation.exec(page.pathname));
}

// Staff press Submit themselves in the tab the worker filled. This records what
// that tab showed next. It never submits, and it can only move the one ticket
// this PC prepared from Ready to Apply to Applied.
export async function reportReviewSubmitted(request: Request, value: unknown, input: unknown) {
  const requestId = queueUuid(value, "request ID");
  const credential = workerHash(request);
  const body = queueObject(input, ["applicationId", "candidateId", "jobId", "profileVersion", "resumeVersionId", "exportId",
    "contentSha256", "confirmationUrl"]);
  const [applicationId, candidateId, jobId, resumeVersionId, exportId] = (["applicationId", "candidateId", "jobId", "resumeVersionId",
    "exportId"] as const).map(name => queueUuid(body[name], name));
  if (typeof body.profileVersion !== "string" || !body.profileVersion || body.profileVersion.length > 200 ||
      typeof body.contentSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.contentSha256) ||
      typeof body.confirmationUrl !== "string" || body.confirmationUrl.length > 500) {
    throw new BrowserWorkerQueueError(400, "Invalid submission confirmation");
  }
  const reviewed = `FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
    WHERE q.id=$1 AND w.credential_hash=$2 AND w.revoked_at IS NULL AND q.application_id=$3 AND q.candidate_id=$4 AND q.job_id=$5
      AND q.profile_version=$6 AND q.resume_version_id=$7 AND q.export_id=$8 AND q.content_sha256=$9
      AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation'
      AND q.status='prepared' AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb`;
  const binding = [requestId, credential, applicationId, candidateId, jobId, body.profileVersion, resumeVersionId, exportId, body.contentSha256];
  const connection = sql();
  const [source] = await connection.transaction<{ jobUrl: string }[]>([
    connection.query(`SELECT q.job_url AS "jobUrl" ${reviewed}`, binding),
  ]);
  if (!source[0]) throw new BrowserWorkerQueueError(409, "This confirmation does not match a Review from this worker");
  if (!confirmsPosting(source[0].jobUrl, body.confirmationUrl)) {
    throw new BrowserWorkerQueueError(400, "The confirmation page belongs to a different posting");
  }

  const now = new Date().toISOString();
  const updates = { ...buildAppliedApplicationUpdates({ applied_at: null, completed_at: null, ae_applied_at: null,
    ae_stage: "ready_for_application", application_stage: "ready_for_application" }, { userId: null, name: ACTOR }, now),
  ...applicationAutomation({ status: "applied", explicitFollowUp: false, explicitNextAction: false, explicitAssignmentDue: false }) };
  const parameters: unknown[] = [...binding, now, NOTE, ACTOR, new URL(body.confirmationUrl).origin + new URL(body.confirmationUrl).pathname];
  const set = Object.entries(updates).map(([column, next]) => {
    const slot = "$" + parameters.push(next);
    return `${column}=${column === "completed_at" ? `coalesce(a.completed_at,${slot})` : slot}`;
  }).join(",");
  const [, rows] = await connection.transaction<{ status: "applied"; duplicate: boolean }[]>([
    connection.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE", [applicationId]),
    connection.query(`WITH reviewed AS MATERIALIZED (
      SELECT q.id,q.application_id,q.candidate_id,q.job_id,q.worker_id,q.requested_by ${reviewed} FOR SHARE OF w
    ), eligible AS MATERIALIZED (
      SELECT a.id,a.status,r.worker_id,r.requested_by FROM applications a JOIN reviewed r ON r.application_id=a.id
        AND r.candidate_id=a.candidate_id AND r.job_id=a.job_id
      WHERE a.applied_at IS NULL AND a.ae_applied_at IS NULL AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.status IN ('assigned','in_progress','stacked') AND NOT (${aiApplyManualTakeoverSql("a")})
        AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
    ), changed AS (
      UPDATE applications a SET ${set} FROM eligible e WHERE a.id=e.id RETURNING a.id
    ), event AS (
      INSERT INTO application_events(application_id,from_status,to_status,note)
      SELECT e.id,e.status,'applied',$11 FROM changed c JOIN eligible e ON e.id=c.id
    ), history AS (
      INSERT INTO application_stage_history(application_id,from_stage,to_stage,changed_at,changed_by_name,reason,source)
      SELECT id,'ready_for_application','applied',$10::timestamptz,$12,$11,'ai_auto_apply' FROM changed
    ), audit AS (
      INSERT INTO audit_logs(action,entity_type,entity_id,metadata)
      SELECT 'application.updated','application',e.id,jsonb_build_object('source','ai_auto_apply','stage','applied',
        'evidenceType','staff_submission_confirmation','confirmationUrl',$13::text,'workerId',e.worker_id,
        'requestedBy',e.requested_by,'requestId',$1::uuid) FROM changed c JOIN eligible e ON e.id=c.id
    ) SELECT 'applied' AS status,false AS duplicate FROM changed
      UNION ALL SELECT 'applied',true FROM applications a JOIN reviewed r ON r.application_id=a.id
        WHERE a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL`, parameters),
  ]);
  if (!rows[0]) throw new BrowserWorkerQueueError(409, "This ticket is no longer waiting for submission");
  if (!rows[0].duplicate) {
    backgroundDispatch(triggerWebhooks("application.updated", { application_id: applicationId, updates: Object.keys(updates),
      updated_by: null, source: "ai_auto_apply", request_id: requestId }));
  }
  return { requestId, ...rows[0] };
}
