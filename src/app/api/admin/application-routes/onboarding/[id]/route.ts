import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { jobApplicationRouteObservationsEnabled } from "@/server/services/jobApplicationRouteService";
import { resolveJobApplicationPlatformOnboarding } from "@/server/repositories/jobApplicationRouteRepository";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { context: user, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    if (!jobApplicationRouteObservationsEnabled()) throw new PortalCoverageError(409, "Route observation is disabled");
    const { id } = await context.params;
    if (!uuid.test(id)) throw new PortalCoverageError(400, "Invalid onboarding task ID");
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["status", "reason"].includes(key)) ||
        !["ready", "rejected"].includes(body.status) || typeof body.reason !== "string" ||
        body.reason.trim().length < 8 || body.reason.length > 500) {
      throw new PortalCoverageError(400, "Invalid platform onboarding resolution");
    }
    const resolved = await resolveJobApplicationPlatformOnboarding({ onboardingId: id, actorUserId: user!.user.id,
      status: body.status as "ready" | "rejected", reason: body.reason.trim() });
    if (!resolved) throw new PortalCoverageError(409, "This onboarding task could not be resolved");
    return NextResponse.json({ resolved: true, status: body.status });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 503;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Platform onboarding is temporarily unavailable" }, { status });
  }
}
