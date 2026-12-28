import { RESUME_EVIDENCE_VARIANT } from "@/lib/ai/application-agents/workflowStages";
import { sha256Hex } from "@/lib/sha256";
import { queryOne } from "@/server/db/neon";
import type { ApplicationResumeExportRow } from "@/server/repositories/applicationResumeExportsRepository";

const pdfSha256 = /^[a-f0-9]{64}$/;

export function savedStudioResumeRevisionSql(versionAlias = "v") {
  const version = `to_jsonb(${versionAlias})`;
  return `${versionAlias}.id::text || ':' || encode(sha256(convert_to(
    jsonb_build_array(${version}->'content',${version}->'formatting',${version}->'generated_text')::text,'UTF8')), 'hex')`;
}

// Studio receipts bind the saved document as well as the PDF bytes. Historical
// P29 uses a different checksum and retains its own exact-export recovery gate.
export function currentApprovedRevisionSql(versionAlias: "v" | "rv") {
  const receipt = `to_jsonb(${versionAlias})->'release_receipt'`;
  return `(${receipt}->>'revision' IS NULL OR ${receipt}->>'command'='P29'
    OR ${receipt}->>'revision'=(${savedStudioResumeRevisionSql(versionAlias)}))`;
}

// Export and version aliases are supplied only by the enclosing repository SQL.
// Dry-run views also use this gate before exposing the option to recover a PDF.
export function recoverableStudioPdfSql(exportAlias = "x", versionAlias = "v") {
  const x = exportAlias;
  const v = versionAlias;
  const version = `to_jsonb(${v})`;
  const receipt = `${version}->'release_receipt'`;
  return `(${x}.resume_version_id=${v}.id AND ${x}.application_id=${v}.application_id
    AND ${x}.status='created' AND ${x}.export_type='pdf' AND ${v}.status='approved'
    AND ${x}.content_sha256 ~ '^[a-f0-9]{64}$' AND ${x}.file_size_bytes BETWEEN 5 AND 1999999
    AND jsonb_typeof(${version}->'content')='object'
    AND ${receipt}->>'exportId'=${x}.id::text AND ${receipt}->>'pdfHash'=${x}.content_sha256
    AND ${receipt}->>'contentHash' ~ '^[a-f0-9]{64}$'
    AND ${receipt}->>'revision'=(${savedStudioResumeRevisionSql(v)})
    AND ${receipt}->>'approvedBy' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND ${receipt}->>'approvedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,3})?Z$'
    AND EXISTS (
      SELECT 1 FROM applications approved_ticket
      JOIN application_ai_workflows approved_workflow ON approved_workflow.id=approved_ticket.ai_workflow_id
      WHERE approved_ticket.id=${x}.application_id AND approved_ticket.tailored_resume_version_id=${v}.id
        AND ${v}.candidate_id=approved_ticket.candidate_id AND ${v}.job_id=approved_ticket.job_id
        AND ${v}.workflow_id=approved_workflow.id
        AND to_jsonb(approved_workflow)->>'application_id'=approved_ticket.id::text
        AND to_jsonb(approved_workflow)->>'status'='completed'
        AND approved_workflow.config_snapshot->>'pipelineVariant'='${RESUME_EVIDENCE_VARIANT}'
        AND coalesce(approved_ticket.application_stage,approved_ticket.ae_stage) IN ('ready_for_application','ready_for_muse','grunter_apply','applied')
        AND (approved_ticket.review_status='approved' OR (approved_ticket.review_status='not_required'
          AND to_jsonb(approved_ticket)->>'ae_reviewed_at' IS NOT NULL))
        AND to_jsonb(approved_ticket)->>'source_type' IS DISTINCT FROM 'custom_interview'
    ))`;
}

type ApprovedStudioSnapshot = {
  byteLength: number;
  content: unknown;
  content_hash: string;
  revision: string;
  approved_by: string;
  approved_at: string;
  stage: string;
  review_status: string;
};

export async function getApprovedStudioPdfSnapshot(record: ApplicationResumeExportRow): Promise<ApprovedStudioSnapshot | null> {
  const size: unknown = record.file_size_bytes;
  const byteLength = typeof size === "string" && /^[0-9]+$/.test(size) ? Number(size) : size;
  if (record.status !== "created" || record.export_type !== "pdf" || !pdfSha256.test(record.content_sha256 ?? "") ||
    typeof byteLength !== "number" || !Number.isInteger(byteLength) || byteLength < 5 || byteLength > 1_999_999) return null;

  const snapshot = await queryOne<Omit<ApprovedStudioSnapshot, "byteLength">>(`
    SELECT to_jsonb(v)->'content' AS content,to_jsonb(v)->'release_receipt'->>'contentHash' AS content_hash,
      to_jsonb(v)->'release_receipt'->>'revision' AS revision,to_jsonb(v)->'release_receipt'->>'approvedBy' AS approved_by,
      to_jsonb(v)->'release_receipt'->>'approvedAt' AS approved_at,coalesce(a.application_stage,a.ae_stage) AS stage,a.review_status
    FROM application_resume_exports x JOIN application_resume_versions v ON v.id=x.resume_version_id
    JOIN applications a ON a.id=x.application_id
    WHERE x.id=$1 AND x.application_id=$2 AND x.resume_version_id=$3 AND x.content_sha256=$4 AND x.file_size_bytes=$5
      AND ${recoverableStudioPdfSql()}`,
  [record.id, record.application_id, record.resume_version_id, record.content_sha256, byteLength]);
  return snapshot ? { ...snapshot, byteLength } : null;
}

export async function canRecoverApprovedStudioPdf(record: ApplicationResumeExportRow): Promise<boolean> {
  return Boolean(await getApprovedStudioPdfSnapshot(record));
}

export async function recoverApprovedStudioPdf(record: ApplicationResumeExportRow, snapshot: ApprovedStudioSnapshot, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { getStudioApprovalPdf } = await import("./studioResumePdf");
  signal?.throwIfAborted();
  const pdf = await getStudioApprovalPdf(record.resume_version_id, snapshot.content);
  signal?.throwIfAborted();
  if (!pdf || pdf.contentHash !== snapshot.content_hash || pdf.pdfHash !== record.content_sha256 ||
      pdf.bytes.byteLength !== snapshot.byteLength || new TextDecoder().decode(pdf.bytes.subarray(0, 5)) !== "%PDF-" ||
      await sha256Hex(pdf.bytes) !== record.content_sha256) {
    throw new Error("Studio could not reproduce the exact approved résumé PDF.");
  }

  const current = await getApprovedStudioPdfSnapshot(record);
  signal?.throwIfAborted();
  if (!current || current.revision !== snapshot.revision || current.content_hash !== snapshot.content_hash ||
      current.approved_by !== snapshot.approved_by || current.approved_at !== snapshot.approved_at ||
      current.stage !== snapshot.stage || current.review_status !== snapshot.review_status) {
    throw new Error("The approved Studio résumé changed during recovery.");
  }
  return pdf.bytes;
}
