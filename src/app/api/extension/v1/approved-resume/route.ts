// GET /api/extension/v1/approved-resume?applicationId=<uuid>
// Scope: extension:resume:read
// Returns the bytes of the ticket's current approved résumé PDF, the same file as
// "Download approved PDF" on the Application Queue. For machine clients (the Muse
// agent) that hold an API key and have no staff browser session.

import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, extensionError, EXTENSION_SCOPES } from "@/lib/extensionAuth";
import { attachmentHeader } from "@/lib/resumeFileName";
import { approvedResumeFileName } from "@/server/services/approvedResumeFileName";
import { queryOne } from "@/server/db/neon";
import { APPROVED_RESUME_PDF_JOIN } from "@/server/repositories/applicationsRepository";
import { findExportById } from "@/server/repositories/applicationResumeExportsRepository";
import { evidenceResumeExportIsAllowed } from "@/server/services/resumeEvidenceReleaseService";
import { readApprovedResumePdf } from "@/server/services/approvedResumePdfDownload";
import { canRecoverApprovedStudioPdf } from "@/server/services/approvedStudioPdfRecovery";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const auth = await authenticateExtension(request, EXTENSION_SCOPES.resumeRead);
  if (auth instanceof NextResponse) return auth;

  const applicationId = request.nextUrl.searchParams.get("applicationId") ?? "";
  if (!UUID.test(applicationId)) return extensionError("validation_error", "applicationId must be the ticket's id.", 400);

  try {
    const approved = await queryOne<{ export_id: string | null; candidate_id: string }>(
      `SELECT approved_pdf.id::text AS export_id, a.candidate_id
         FROM applications a
         LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
         ${APPROVED_RESUME_PDF_JOIN}
        WHERE a.id = $1`,
      [applicationId],
    );
    if (!approved) return extensionError("not_found", "No ticket has that id.", 404);
    if (auth.key.candidate_id && auth.key.candidate_id !== approved.candidate_id) {
      return extensionError("forbidden", "This key cannot access this candidate's résumé.", 403);
    }
    const record = approved.export_id ? await findExportById(approved.export_id) : null;
    if (!record) return extensionError("not_found", "This ticket has no approved résumé PDF.", 404);
    const recovery = await canRecoverApprovedStudioPdf(record);
    if (!recovery && !await evidenceResumeExportIsAllowed(applicationId, record.resume_version_id, record.id)) {
      return extensionError("validation_error", "This is not the current approved resume PDF.", 409);
    }
    const bytes = await readApprovedResumePdf(record, { allowStudioRecovery: recovery, signal: request.signal });
    const fileName = await approvedResumeFileName(applicationId, record.file_name);
    return new NextResponse(new Blob([new Uint8Array(bytes)]), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": attachmentHeader(fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[approved-resume] download failed", error instanceof Error ? error.message : typeof error);
    return extensionError("internal_error", "The approved PDF could not be retrieved. Please retry.", 502);
  }
}
