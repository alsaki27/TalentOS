import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import {
  approveJobApplicationRouteObservation, exactPublicHttpsUrl, jobApplicationRouteObservationsEnabled,
  rejectJobApplicationRouteObservation,
} from "@/server/services/jobApplicationRouteService";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idempotency = /^[A-Za-z0-9._:-]{8,200}$/;
const actions = new Set(["approve", "reject", "claim", "release", "propose_correction"]);
const requestDigest = (body: Record<string, unknown>) => createHash("sha256").update(JSON.stringify(body)).digest("hex");

type CaseSnapshot = {
  job_id: string;
  owner_user_id: string | null;
  latest_observation_id: string | null;
};

async function getCaseSnapshot(id: string) {
  return queryOne<CaseSnapshot>(
    `SELECT c.job_id::text,c.owner_user_id::text,c.latest_observation_id::text
       FROM job_application_route_cases c JOIN job_application_routes r ON r.id=c.route_id
      WHERE c.id=$1::uuid`, [id]);
}

function isVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validateCommon(body: Record<string, unknown>) {
  return typeof body.reason === "string" && body.reason.trim().length >= 8 && body.reason.length <= 500 &&
    isVersion(body.expectedRouteVersion) && typeof body.idempotencyKey === "string" && idempotency.test(body.idempotencyKey);
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { context: user, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    if (!jobApplicationRouteObservationsEnabled()) throw new PortalCoverageError(409, "Route observation is disabled");
    const { id } = await context.params;
    if (!uuid.test(id)) throw new PortalCoverageError(400, "Invalid case ID");
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.action !== "string" || !actions.has(body.action)) {
      throw new PortalCoverageError(400, "Invalid route case request");
    }
    const action = body.action;
    const commonKeys = ["action", "reason", "expectedRouteVersion", "idempotencyKey"];
    const extraKeys = action === "approve" || action === "reject" ? ["observationId"]
      : action === "claim" || action === "release" ? ["expectedOwnerUserId"]
        : ["expectedObservationId", "routeKind", "destinationUrl"];
    if (Object.keys(body).some(key => ![...commonKeys, ...extraKeys].includes(key)) || !validateCommon(body)) {
      throw new PortalCoverageError(400, "Invalid route case request");
    }

    const snapshot = await getCaseSnapshot(id);
    if (!snapshot) throw new PortalCoverageError(404, "Route case not found");
    const actorUserId = user!.user.id;

    if (action === "claim" || action === "release") {
      const expectedOwnerUserId = action === "claim" ? null : actorUserId;
      if (body.expectedOwnerUserId !== expectedOwnerUserId) throw new PortalCoverageError(400, "Invalid expected case owner");
      const row = await queryOne<{ outcome: "accepted" | "idempotent" | "stale" | "rejected"; owner_user_id: string | null; route_version: number }>(
        `SELECT outcome,owner_user_id::text,route_version::int AS route_version
           FROM mutate_job_application_route_case_ownership($1::uuid,$2::uuid,$3::text,$4::bigint,$5::uuid,$6::text,$7::text,$8::text)`,
        [id, actorUserId, action, body.expectedRouteVersion, expectedOwnerUserId, body.reason.trim(), body.idempotencyKey,
          requestDigest({ caseId: id, actorUserId, action, expectedRouteVersion: body.expectedRouteVersion,
            expectedOwnerUserId, reason: body.reason.trim() })],
      );
      if (row?.outcome === "stale") throw new PortalCoverageError(409, "Case ownership or route changed; refresh before continuing");
      if (!row || (row.outcome !== "accepted" && row.outcome !== "idempotent")) throw new PortalCoverageError(409, "This case cannot be claimed or released");
      return NextResponse.json({ outcome: row.outcome, ownerUserId: row.owner_user_id, routeVersion: row.route_version });
    }

    if (action === "propose_correction") {
      const expectedObservationId = body.expectedObservationId;
      const normalizedDestination = exactPublicHttpsUrl(body.destinationUrl);
      if ((expectedObservationId !== null && (typeof expectedObservationId !== "string" || !uuid.test(expectedObservationId))) ||
          (body.routeKind !== "external" && body.routeKind !== "direct_site") ||
          !normalizedDestination) {
        throw new PortalCoverageError(400, "Enter a valid exact public HTTPS destination and route type");
      }
      if (snapshot.owner_user_id !== actorUserId) throw new PortalCoverageError(409, "Claim this case before proposing a correction");
      const digest = requestDigest({ caseId: id, actorUserId, expectedRouteVersion: body.expectedRouteVersion,
        expectedObservationId, routeKind: body.routeKind, destinationUrl: normalizedDestination, reason: body.reason.trim() });
      const row = await queryOne<{ outcome: "needs_review" | "idempotent" | "stale" | "rejected"; observation_id: string | null; route_version: number; destination_status: string }>(
        `SELECT outcome,observation_id::text,route_version::int AS route_version,destination_status
           FROM propose_job_application_route_correction($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::text)`,
        [id, actorUserId, body.expectedRouteVersion, expectedObservationId, body.routeKind, normalizedDestination,
          body.reason.trim(), body.idempotencyKey, digest],
      );
      if (row?.outcome === "stale") throw new PortalCoverageError(409, "Case or route changed; refresh before proposing a correction");
      if (!row || (row.outcome !== "needs_review" && row.outcome !== "idempotent")) throw new PortalCoverageError(409, "This corrected link cannot be proposed");
      return NextResponse.json({ outcome: row.outcome, observationId: row.observation_id,
        routeVersion: row.route_version, destinationStatus: row.destination_status });
    }

    if (typeof body.observationId !== "string" || !uuid.test(body.observationId)) throw new PortalCoverageError(400, "Invalid route observation");
    if (!snapshot.latest_observation_id) throw new PortalCoverageError(404, "No current observation is available for this case");
    if (snapshot.latest_observation_id !== body.observationId) throw new PortalCoverageError(409, "A newer observation arrived; refresh before reviewing");
    const input = { jobId: snapshot.job_id, observationId: body.observationId, actorUserId,
      expectedRouteVersion: body.expectedRouteVersion, reason: body.reason.trim(), idempotencyKey: body.idempotencyKey as string };
    const result = action === "approve" ? await approveJobApplicationRouteObservation(input) : await rejectJobApplicationRouteObservation(input);
    if (result.outcome === "stale") throw new PortalCoverageError(409, "Route changed while this case was open; refresh before reviewing");
    if (result.outcome !== "accepted" && result.outcome !== "idempotent") throw new PortalCoverageError(409, "This observation cannot be reviewed");
    return NextResponse.json({ outcome: result.outcome, destinationStatus: result.destinationStatus, routeVersion: result.routeVersion });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 503;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Route case update is temporarily unavailable" }, { status });
  }
}
