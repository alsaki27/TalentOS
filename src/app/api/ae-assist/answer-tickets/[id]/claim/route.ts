import { candidateTeamEligibleSql } from "@/server/services/candidateApplicationTeam";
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

    const noticeId = request.headers.get("x-notification-id");
    if (noticeId !== null && !isApplicationFactUuid(noticeId)) {
      throw new BrowserWorkerQueueError(400, "Invalid notification.");
    }
    // Optional for the original AE Assist flow. Popup claims must still match the
    // current team membership, original run, and ticket at UPDATE time.
    const noticeGuard = noticeId ? `AND EXISTS (
      SELECT FROM notifications n JOIN candidate_application_team t ON t.user_id=p.user_id AND t.candidate_id=a.candidate_id
      WHERE n.id=$3::uuid AND n.type='warning' AND n.user_id=p.user_id::text
        AND ${candidateTeamEligibleSql("t","p")}
        AND n.entity_type='ai_apply_attention:'||t.candidate_id::text||':'||extract(epoch FROM t.assigned_at)::text
        AND n.entity_id=md5(concat_ws('|',q.id::text,q.result->>'reason'))::uuid
        AND n.link LIKE '%aiApplyTicket='||a.id::text||'#%')` : "";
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
            ${noticeGuard}
            AND q.job_url=${pinnedJobUrlSql()}
            AND ${noLaterStaffResetSql("q")}
        )
      RETURNING a.id`, noticeId ? [params.id,context.user.id,noticeId] : [params.id,context.user.id]);
    if (!claimed) throw new BrowserWorkerQueueError(409, "This answer ticket was claimed or resolved. Refresh the desk.");
    return NextResponse.json({ applicationId: claimed.id, assignedToUserId: context.user.id });
  });
}
