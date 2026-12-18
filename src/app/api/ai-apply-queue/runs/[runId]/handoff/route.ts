import { NextResponse } from 'next/server';
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from '@/lib/auth';
import { isAiApplyQueueEnabled } from '@/lib/aiApplyQueue';
import { isApplicationFactUuid } from '@/lib/candidateApplicationFacts';
import { assertQueueOperatorOrigin, queueResponse } from '@/app/api/browser-worker/v3/_http';
import { readPrepareJson } from '@/server/services/browserWorkerPrepareService';
import { BrowserWorkerQueueError } from '@/server/services/browserWorkerQueueService';
import { completeAiApplyHandoff } from '@/server/services/aiApplyStaffRecovery';

export const dynamic = 'force-dynamic';

export function POST(request: Request, {params}: {params:{runId:string}}) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, 'AI Apply Queue is disabled.');
    if (!isApplicationFactUuid(params.runId)) throw new BrowserWorkerQueueError(400, 'Invalid activity ID.');
    const body = await readPrepareJson(request) as {action?: unknown} | null;
    const action = body?.action;
    if (!body || Object.keys(body).length !== 1 || (action !== 'take_over' && action !== 'sign_in_completed' && action !== 'prerequisite_completed')) {
      throw new BrowserWorkerQueueError(400, 'Select an available action for this activity.');
    }
    return NextResponse.json(await completeAiApplyHandoff(params.runId, context.user.id, action));
  });
}
