import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { query } from "@/server/db/neon";
import { aiRunReasonSql, aiRunStatusSql, emailReceiptSql, nativeLinkedInAttemptSql, receiptPostingUrlSql, receiptProviderTimeSql, receiptReferenceSql, staffReceiptSql, visibleQuestionsSql } from "@/server/repositories/aiApplyQueueProjection";
import { answerChecksEnabled } from "@/server/services/aiApplyAgents/answerHandoff";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled.");
    const cursor = new URL(request.url).searchParams.get("cursor");
    if (!isApplicationFactUuid(params.id) || (cursor !== null && !isApplicationFactUuid(cursor))) {
      throw new BrowserWorkerQueueError(400, "Invalid ticket or history cursor.");
    }
    const size = 20;
    const attempts = await query<{ eventId: string } & Record<string, unknown>>(`
      WITH history AS (
        SELECT ai_job.id AS "eventId", ai_job.id AS "requestId", ai_state.status,
          ${aiRunReasonSql} AS reason, ai_job.result->>'informationReason' AS "informationReason", ${visibleQuestionsSql} AS "missingQuestions",
          w.label AS "workerLabel", p.display_name AS "requestedByName", ai_job.created_at AS "createdAt",
          ai_job.started_at AS "startedAt", CASE WHEN ai_state.status='submitting' THEN NULL
            ELSE coalesce(ai_attempt.confirmed_at,ai_attempt.observed_at,ai_job.completed_at) END AS "completedAt",
          ai_job.attempt, ${receiptReferenceSql} AS "externalReference", ai_attempt.confirmed_at AS "confirmedAt",
          ${receiptPostingUrlSql} AS "receiptPostingUrl", ${staffReceiptSql} AS "staffVerifiedReceipt",
          ${emailReceiptSql} AS "emailVerifiedReceipt", ${receiptProviderTimeSql} AS "receiptProviderSentAt",
          ${nativeLinkedInAttemptSql} AS "nativeLinkedInAttempt", ai_attempt.started_at AS "submissionStartedAt"
        FROM browser_worker_queue_jobs ai_job
        LEFT JOIN browser_worker_submission_attempts ai_attempt ON ai_attempt.request_id=ai_job.id
        CROSS JOIN LATERAL (SELECT ${aiRunStatusSql(await answerChecksEnabled())} AS status) ai_state
        LEFT JOIN browser_worker_queue_workers w ON w.id=ai_job.worker_id
        LEFT JOIN profiles p ON p.user_id=ai_job.requested_by
        WHERE ai_job.application_id=$1 AND ai_job.queue_lane='ai_apply'
        UNION ALL
        SELECT e.id,NULL::uuid,'routing_blocked',e.reason,NULL::text,'[]'::jsonb,NULL::text,p.display_name,e.created_at,
          NULL::timestamptz,e.created_at,0,NULL::text,NULL::timestamptz,NULL::text,NULL::boolean,
          NULL::boolean,NULL::text,NULL::boolean,NULL::timestamptz
        FROM browser_worker_queue_routing_events e LEFT JOIN profiles p ON p.user_id=e.requested_by
        WHERE e.application_id=$1 AND NOT starts_with(e.idempotency_key,'browser-grant:')
      )
      SELECT * FROM history h WHERE $2::uuid IS NULL OR (h."createdAt",h."eventId") <
        (SELECT h0."createdAt",h0."eventId" FROM history h0 WHERE h0."eventId"=$2)
      ORDER BY h."createdAt" DESC,h."eventId" DESC LIMIT $3`, [params.id,cursor,size+1]);
    return NextResponse.json({attempts: attempts.slice(0,size), nextCursor: attempts.length > size ? attempts[size-1].eventId : null});
  });
}
