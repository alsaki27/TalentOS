import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { queryOne } from "@/server/db/neon";
import { pinnedJobUrlSql } from "@/server/services/browserWorkerEmployerPolicy";
import { noLaterStaffResetSql } from "@/server/services/aiApplyRecoveryEvidence";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");

    const claimed = await queryOne<{ id: string }>(`UPDATE applications a
      SET assigned_to_user_id=$2,assigned_to=p.display_name,updated_at=now()
      FROM profiles p,jobs j
      WHERE a.id=$1 AND a.assigned_to_user_id IS NULL
        AND p.user_id=$2 AND p.is_active
        AND j.id=a.job_id AND j.is_active
        AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND EXISTS (
          SELECT FROM (
            SELECT * FROM browser_worker_queue_jobs
            WHERE application_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1
          ) q
          WHERE q.queue_lane='ai_apply' AND q.status='needs_human'
            AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
            AND CASE WHEN jsonb_typeof(q.result->'missingQuestions')='array' THEN jsonb_array_length(q.result->'missingQuestions')>0 ELSE false END
            AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id
            AND q.job_url=${pinnedJobUrlSql()}
            AND ${noLaterStaffResetSql("q")}
        )
      RETURNING a.id`, [params.id, context.user.id]);
    if (!claimed) throw new BrowserWorkerQueueError(409, "This answer ticket was claimed or resolved. Refresh the desk.");
    return NextResponse.json({ applicationId: claimed.id, assignedToUserId: context.user.id });
  });
}
