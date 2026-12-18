import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { auditSubmissionRecordObservations } from "@/server/services/submissionRecordAuditService";

export const dynamic = "force-dynamic";

/** Staff-only proposal preview. No recorder event is promoted to an approved fact. */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  if (!SUBMISSION_UUID.test(params.id)) return NextResponse.json({ error:"Candidate not found." }, { status:404 });
  try {
    const audit = await auditSubmissionRecordObservations(params.id);
    return NextResponse.json(audit, { headers:{ "Cache-Control":"private, no-store" } });
  } catch {
    return NextResponse.json({ error:"Could not audit submission observations." }, { status:500 });
  }
}
