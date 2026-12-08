import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { queryOne } from "@/server/db/neon";
import { linkedInConfirmationImage } from "@/server/services/linkedinConfirmationImage";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { runId: string } }) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const missing = () => NextResponse.json({ error: "Confirmation image unavailable." }, { status: 404 });
  if (!isAiApplyQueueEnabled() || !isApplicationFactUuid(params.runId)) return missing();
  const row = await queryOne<{image: string}>(`SELECT s.receipt->>'confirmationImage' AS image
    FROM browser_worker_submission_attempts s JOIN browser_worker_queue_jobs q ON q.id=s.request_id
    WHERE s.request_id=$1 AND q.queue_lane='ai_apply' AND s.evidence_type='worker_browser'
      AND s.status IN ('submitted','receipt_sync_pending')
      AND q.browser_policy->>'kind'='linkedin_easy_apply'`, [params.runId]);
  const image = linkedInConfirmationImage(row?.image);
  if (!image) return missing();
  return new Response(Uint8Array.from(image), { headers: {
    "Content-Type": "image/png",
    "Content-Disposition": "inline; filename=linkedin-confirmation.png",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
