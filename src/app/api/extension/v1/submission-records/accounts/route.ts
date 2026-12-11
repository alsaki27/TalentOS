import { NextResponse } from "next/server";
import { extensionError, withExtensionCors } from "@/lib/extensionAuth";
import { parseEmployerAccountObservation } from "@/lib/employerAccountObservation";
import { authenticateRecorder } from "../_auth";
import { listEmployerAccounts, saveEmployerAccountObservation } from "@/server/services/employerAccountLedgerService";

export const dynamic = "force-dynamic";

export const POST = withExtensionCors(async request => {
  const auth = await authenticateRecorder(request);
  if (auth instanceof NextResponse) return auth;
  let event;
  try {
    if (Number(request.headers.get("content-length") || 0) > 8192)
      return extensionError("payload_too_large", "Account observation is too large.", 413);
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 8192)
      return extensionError("payload_too_large", "Account observation is too large.", 413);
    event = parseEmployerAccountObservation(JSON.parse(body));
  } catch {
    return extensionError("validation_error", "Invalid account observation. Passwords and reset tokens are not accepted.", 400);
  }
  if (auth.key.candidate_id && event.candidateId !== auth.key.candidate_id)
    return extensionError("candidate_scope_mismatch", "This key is restricted to another candidate.", 403);
  try {
    const saved = await saveEmployerAccountObservation(event, auth.ownerId, auth.key.id);
    if (!saved) return extensionError("observation_conflict", "Account event changed or candidate is unavailable.", 409);
    return NextResponse.json({ accepted: event.id, accountId: saved.id, state: saved.state },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return extensionError("internal_error", "Could not save account observation. Retry later.", 500);
  }
});

export const GET = withExtensionCors(async request => {
  const auth = await authenticateRecorder(request);
  if (auth instanceof NextResponse) return auth;
  const candidateId = new URL(request.url).searchParams.get("candidate_id") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidateId))
    return extensionError("validation_error", "Choose a candidate.", 400);
  if (auth.key.candidate_id && candidateId.toLowerCase() !== auth.key.candidate_id)
    return extensionError("candidate_scope_mismatch", "This key is restricted to another candidate.", 403);
  try {
    const accounts = await listEmployerAccounts(candidateId, auth.ownerId, auth.key.id);
    return NextResponse.json({ accounts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return extensionError("internal_error", "Could not load employer accounts.", 500);
  }
});

export const OPTIONS = withExtensionCors(async () => new NextResponse(null, { status: 204 }));
