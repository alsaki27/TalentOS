import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { listJobApplicationPlatformOnboarding, listJobApplicationRouteCases } from "@/server/repositories/jobApplicationRouteRepository";
import { jobApplicationRouteObservationsEnabled } from "@/server/services/jobApplicationRouteService";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  if (!jobApplicationRouteObservationsEnabled()) return NextResponse.json({ enabled: false, cases: [] }, { headers: { "Cache-Control": "no-store, private" } });
  try {
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status");
    const status = rawStatus && ["open", "assigned", "resolved", "rejected"].includes(rawStatus)
      ? rawStatus as "open" | "assigned" | "resolved" | "rejected" : undefined;
    const parsedLimit = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isInteger(parsedLimit) ? Math.max(1, Math.min(parsedLimit, 100)) : 50;
    const jobId = url.searchParams.get("jobId")?.trim() || undefined;
    if (jobId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
      return NextResponse.json({ error: "Invalid job ID" }, { status: 400 });
    }
    const caseArgs = { limit, after: url.searchParams.get("after") ?? undefined, jobId };
    const casesPromise = status === "open"
      ? Promise.all([listJobApplicationRouteCases({ ...caseArgs, status: "open" }), listJobApplicationRouteCases({ ...caseArgs, status: "assigned" })])
          .then(([open, assigned]) => [...open, ...assigned].sort((a,b) => b.updated_at.localeCompare(a.updated_at)).slice(0,limit))
      : listJobApplicationRouteCases({ ...caseArgs, status });
    const [cases, onboarding] = await Promise.all([
      casesPromise,
      listJobApplicationPlatformOnboarding({ status: "open", limit }),
    ]);
    return NextResponse.json({ enabled: true, cases: cases.map(item => ({
      id: item.id, routeId: item.route_id, jobId: item.job_id, postingKey: item.posting_key, status: item.status,
      ownerUserId: item.owner_user_id, reasonCode: item.reason_code, sourceUrl: item.source_url, jobTitle: item.job_title, company: item.company,
      routeKind: item.candidate_route_kind ?? item.route_kind, destinationUrl: item.candidate_destination_url,
      destinationPlatform: item.candidate_destination_url ? (() => { try { return new URL(item.candidate_destination_url).hostname; } catch { return null; } })() : null,
      destinationStatus: item.destination_status, routeVersion: item.route_version,
      latestObservationId: item.latest_observation_id, observedAt: item.candidate_observed_at ?? item.updated_at,
      observationMethod: item.candidate_observation_method ?? "", evidenceSource: item.candidate_evidence_source ?? "", updatedAt: item.updated_at,
    })), onboarding: onboarding.map(item => ({ id: item.id, key: item.onboarding_key,
      platformId: item.destination_platform_id, platformLabel: item.platform_label, host: item.observed_host,
      status: item.status, reasonCode: item.reason_code, representativeJobId: item.representative_job_id,
      representativeJobTitle: item.representative_job_title, representativeRouteId: item.representative_route_id,
      ownerUserId: item.owner_user_id, evidence: item.evidence, affectedRouteCount: item.affected_route_count,
      affectedRouteIds: item.affected_route_ids, affectedCaseIds: item.affected_case_ids,
      createdAt: item.created_at, updatedAt: item.updated_at })),
      viewerUserId: context!.user.id, nextAfter: cases.length === limit ? cases.at(-1)?.id ?? null : null }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return NextResponse.json({ error: "Application route cases are temporarily unavailable" }, { status: 503 });
  }
}
