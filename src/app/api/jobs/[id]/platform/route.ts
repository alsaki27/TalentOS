import { NextRequest, NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { clearJobPlatformOverride, setJobPlatformOverride } from "@/server/repositories/jobsRepository";
import { readPrepareJson, BrowserWorkerPrepareError } from "@/server/services/browserWorkerPrepareService";
import { isUuid } from "@/server/services/automationActivity";

export const dynamic = "force-dynamic";

function reasonFrom(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const reason = (body as Record<string, unknown>).reason;
  return typeof reason === "string" && reason.trim().length >= 5 && reason.trim().length <= 500 ? reason.trim() : null;
}

function assertOrigin(request: NextRequest) {
  if (!request.headers.has("origin")) return false;
  try { assertStaffOperatorOrigin(request); return true; }
  catch (error) { if (error instanceof BrowserWorkerPrepareError) return false; throw error; }
}

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof BrowserWorkerPrepareError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Error && error.message === "Job not found") return NextResponse.json({ error: "Job not found." }, { status: 404 });
  if (error instanceof Error && error.message.includes("changed during platform override")) return NextResponse.json({ error: "Job changed while saving. Refresh and retry." }, { status: 409 });
  if (error instanceof Error && error.message.startsWith("Unknown job platform:")) return NextResponse.json({ error: "Unknown platform." }, { status: 400 });
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  if (!isUuid(params.id)) return NextResponse.json({ error: "Invalid job ID." }, { status: 400 });
  if (!assertOrigin(request)) return NextResponse.json({ error: "Same-origin manager request required" }, { status: 403 });
  let body: unknown;
  try { body = await readPrepareJson(request, 32); } catch (error) { return errorResponse(error, "Invalid request body."); }
  if (!object(body) || Object.keys(body).some((key) => !["platformId", "reason"].includes(key))) {
    return NextResponse.json({ error: "Expected only platformId and reason." }, { status: 400 });
  }
  const reason = reasonFrom(body);
  const platformId = body.platformId;
  if (!reason || typeof platformId !== "string") return NextResponse.json({ error: "Choose a platform and provide a reason (5–500 characters)." }, { status: 400 });
  try {
    return NextResponse.json(await setJobPlatformOverride(params.id, platformId, context!.user.id, reason));
  } catch (error) { return errorResponse(error, "Could not save job platform correction."); }
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  if (!isUuid(params.id)) return NextResponse.json({ error: "Invalid job ID." }, { status: 400 });
  if (!assertOrigin(request)) return NextResponse.json({ error: "Same-origin manager request required" }, { status: 403 });
  let body: unknown;
  try { body = await readPrepareJson(request, 32); } catch (error) { return errorResponse(error, "Invalid request body."); }
  if (!object(body) || Object.keys(body).some((key) => key !== "reason")) {
    return NextResponse.json({ error: "Expected only a reason." }, { status: 400 });
  }
  const reason = reasonFrom(body);
  if (!reason) return NextResponse.json({ error: "Provide a reason for clearing this override (5–500 characters)." }, { status: 400 });
  try {
    return NextResponse.json(await clearJobPlatformOverride(params.id, context!.user.id, reason));
  } catch (error) { return errorResponse(error, "Could not clear the platform correction."); }
}
