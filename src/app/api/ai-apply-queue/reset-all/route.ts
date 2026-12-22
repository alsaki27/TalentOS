import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { invalidAiApplyQueueFilters, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { resetAllAiApplyActivities } from "@/server/services/aiApplyRoutingService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    const { searchParams } = new URL(request.url);
    if (searchParams.has("applicationId") || invalidAiApplyQueueFilters(searchParams)) throw new BrowserWorkerQueueError(400, "Invalid AI Apply Queue filters.");
    const parsedFilters = parseAiApplyQueueFilters(searchParams);
    // Optional facets only enter the immutable snapshot when selected. This
    // preserves old cursor shapes while keeping route-filtered resets scoped.
    const { activityDate, activityZone, platform, routeStatus, destinationPlatform, worker, blocker, method, ...filters } = parsedFilters;
    const snapshotFilters = { ...filters,
      ...(activityDate ? { activityDate, activityZone: activityZone || "UTC" } : {}),
      ...(worker ? { worker } : {}), ...(blocker ? { blocker } : {}), ...(method ? { method } : {}),
      ...(platform ? { platform } : {}), ...(routeStatus ? { routeStatus } : {}),
      ...(destinationPlatform ? { destinationPlatform } : {}),
    };
    return NextResponse.json(await resetAllAiApplyActivities(
      context.user.id, searchParams.get("cursor"), searchParams.get("view"), snapshotFilters,
      hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES) ? undefined : context.profile.user_id,
    ));
  });
}
