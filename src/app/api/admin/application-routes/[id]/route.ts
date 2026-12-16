import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import {
  approveJobApplicationRouteObservation, jobApplicationRouteObservationsEnabled,
  rejectJobApplicationRouteObservation,
} from "@/server/services/jobApplicationRouteService";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { context: user, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    if (!jobApplicationRouteObservationsEnabled()) throw new PortalCoverageError(409, "Route observation is disabled");
    const { id } = await context.params;
    if (!uuid.test(id)) throw new PortalCoverageError(400, "Invalid case ID");
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["action", "reason", "observationId", "expectedRouteVersion", "idempotencyKey"].includes(key)) ||
        !["approve", "reject"].includes(body.action) || typeof body.reason !== "string" ||
        typeof body.observationId !== "string" || !uuid.test(body.observationId) ||
        body.reason.trim().length < 8 || body.reason.length > 500 || !Number.isSafeInteger(body.expectedRouteVersion) ||
        (body.expectedRouteVersion as number) < 0 || typeof body.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{8,200}$/.test(body.idempotencyKey)) {
      throw new PortalCoverageError(400, "Invalid route review request");
    }
    const item = await queryOne<{ job_id: string; latest_observation_id: string | null }>(
      "SELECT job_id::text,latest_observation_id::text FROM job_application_route_cases WHERE id=$1::uuid", [id]);
    if (!item?.latest_observation_id) throw new PortalCoverageError(404, "No current observation is available for this case");
    if (item.latest_observation_id !== body.observationId) throw new PortalCoverageError(409, "A newer observation arrived; refresh before reviewing");
    const input = { jobId: item.job_id, observationId: body.observationId, actorUserId: user!.user.id,
      expectedRouteVersion: body.expectedRouteVersion as number, reason: body.reason.trim(), idempotencyKey: body.idempotencyKey };
    const result = body.action === "approve" ? await approveJobApplicationRouteObservation(input) : await rejectJobApplicationRouteObservation(input);
    if (result.outcome === "stale") throw new PortalCoverageError(409, "Route changed while this case was open; refresh before reviewing");
    if (result.outcome !== "accepted" && result.outcome !== "idempotent") throw new PortalCoverageError(409, "This observation cannot be reviewed");
    return NextResponse.json({ outcome: result.outcome, destinationStatus: result.destinationStatus, routeVersion: result.routeVersion });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 503;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Route review is temporarily unavailable" }, { status });
  }
}
