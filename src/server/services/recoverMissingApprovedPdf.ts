import { canonicalContent, renderEvidenceReleasePdf } from "@/lib/ai/application-agents/resumeReleasePdf";
import { RESUME_EVIDENCE_VARIANT } from "@/lib/ai/application-agents/workflowStages";
import { sha256Hex } from "@/lib/sha256";
import { queryOne } from "@/server/db/neon";
import {
  readTemporaryResumePdf, removeTemporaryResumePdf, saveTemporaryResumePdf, stagedResumePdfWritesEnabled,
  TEMPORARY_RESUME_PDF_PROVIDER,
} from "@/server/storage/approvedResumePdfStorage";
import { savedStudioResumeRevisionSql } from "./approvedStudioPdfRecovery";

// The caller supplies its own read-only decision CTE, including the current
// reset ID/time or retry evidence. Never let a stale staff action publish a PDF.
type Route = { decision: string; params: unknown[] };
type Source = {
  application_id: string; version_id: string; export_id: string; existing: boolean;
  content: unknown; pdf_hash: string; content_hash: string | null; size: number | null; pin: string;
  evidence_pdf: boolean;
};

// Older exports can lack Studio metadata. Their independently recorded human
// review, evidence document and original export must all agree. An explicit
// hash or revision conflict is never treated as missing metadata.
const revision = savedStudioResumeRevisionSql();
const uuid = "'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'";
const timestamp = "'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'";
const evidenceProof = `proof.ready AND proof.document=v.content
    AND proof.validation->>'exportReady'='true' AND proof.validation->>'textOrderVerified'='true'
    AND proof.validation->>'pdfHash'=x.content_sha256
    AND proof.validation->>'byteLength'=x.file_size_bytes::text
    AND proof.validation->>'contentHash' ~ '^[a-f0-9]{64}$'`;
const source = `
  SELECT a.id AS application_id, v.id AS version_id, v.content, c.name, j.company, j.title,
    v.release_receipt->>'exportId' AS export_id, v.release_receipt->>'pdfHash' AS pdf_hash,
    coalesce(v.release_receipt->>'contentHash',CASE WHEN ${evidenceProof}
      THEN proof.validation->>'contentHash' END) AS content_hash,
    (${evidenceProof}) AS evidence_pdf, x.id IS NOT NULL AS existing, x.file_size_bytes AS size, to_jsonb(x) AS prior_export,
    encode(sha256(convert_to(jsonb_build_array(v.id,v.workflow_id,v.candidate_id,v.job_id,v.target_job_id,
      ${revision},v.release_receipt,v.updated_at,a.review_status,a.ae_reviewed_by_user_id,a.ae_reviewed_at,
      a.reviewed_by_user_id,a.reviewed_at,proof.validation,proof.ready,proof.document=v.content,
      c.name,j.company,j.title,to_jsonb(x))::text,'UTF8')),'hex') AS pin
  FROM decision d JOIN applications a ON a.id=d.id
  JOIN profiles operator ON operator.user_id=$2 AND operator.is_active
  JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
  JOIN application_ai_workflows w ON w.id=a.ai_workflow_id AND w.application_id=a.id
    AND w.status='completed'
  JOIN application_resume_versions v ON v.id=a.tailored_resume_version_id AND v.application_id=a.id
    AND v.workflow_id=w.id AND v.candidate_id=c.id AND v.job_id=j.id AND v.status='approved'
  LEFT JOIN application_resume_exports x ON x.id=CASE WHEN v.release_receipt->>'exportId' ~ ${uuid}
    THEN (v.release_receipt->>'exportId')::uuid END
  LEFT JOIN LATERAL (
    SELECT artifact.data->'documentValidation' AS validation,artifact.data->'studioDocument' AS document,
      artifact.data->>'exportReady'='true' AS ready
    FROM application_ai_stage_runs sr JOIN application_ai_artifacts artifact ON artifact.id=sr.output_artifact_id
      AND artifact.workflow_id=w.id AND artifact.automation_id=sr.automation_id
    WHERE sr.workflow_id=w.id AND sr.automation_id='application_release_editor' AND sr.status='success'
      AND sr.attempt_number>coalesce((w.config_snapshot->'resumeReplayThrough'->>sr.sequence_number::text)::integer,0)
    ORDER BY sr.attempt_number DESC LIMIT 1
  ) proof ON true
  WHERE d.ats AND d.reason='approved_pdf_unavailable'
    AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
    AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
    AND (EXISTS (SELECT 1 FROM target_jobs t WHERE t.id=v.target_job_id AND t.candidate_id=c.id AND t.job_id=j.id)
      OR (v.target_job_id=j.id AND NOT EXISTS (SELECT 1 FROM target_jobs t WHERE t.id=v.target_job_id)))
    AND w.config_snapshot->>'pipelineVariant'='${RESUME_EVIDENCE_VARIANT}'
    AND coalesce(v.pdf_refresh_state,'') NOT IN ('pending','blocked')
    AND jsonb_typeof(v.content)='object'
    AND v.release_receipt->>'exportId' ~ ${uuid}
    AND v.release_receipt->>'pdfHash' ~ '^[a-f0-9]{64}$'
    AND (v.release_receipt->>'approvedBy' IS NULL OR v.release_receipt->>'approvedBy' ~* ${uuid})
    AND (v.release_receipt->>'approvedAt' IS NULL OR v.release_receipt->>'approvedAt' ~ ${timestamp})
    AND (v.release_receipt->>'revision'=(${revision}) OR v.release_receipt->>'revision' IS NULL)
    AND ((v.release_receipt->>'approvedBy' IS NOT NULL AND v.release_receipt->>'approvedAt' IS NOT NULL
          AND v.release_receipt->>'revision' IS NOT NULL
          AND v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$')
      OR (x.content_sha256=v.release_receipt->>'pdfHash' AND x.file_size_bytes BETWEEN 5 AND 1999999
          AND ((a.ae_reviewed_by_user_id IS NOT NULL AND a.ae_reviewed_at>=v.updated_at)
            OR (a.review_status='approved' AND a.reviewed_by_user_id IS NOT NULL AND a.reviewed_at>=v.updated_at))
          AND (v.release_receipt->>'revision' IS NOT NULL
            OR v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$' OR (${evidenceProof}))))
    AND ((x.id IS NULL AND NOT EXISTS (
      SELECT 1 FROM application_resume_exports old WHERE old.application_id=a.id
        AND old.resume_version_id=v.id AND old.export_type='pdf'
    )) OR (x.application_id=a.id AND x.resume_version_id=v.id AND x.status='created' AND x.export_type='pdf'
      AND NOT EXISTS (SELECT 1 FROM application_resume_pdf_archive_jobs q WHERE q.export_id=x.id)
      AND NOT (coalesce(x.storage_provider,'')='sharepoint' AND nullif(btrim(x.storage_url),'') IS NOT NULL)
      AND NOT (coalesce(x.storage_provider,'') IN ('r2','${TEMPORARY_RESUME_PDF_PROVIDER}') AND nullif(btrim(x.file_path),'') IS NOT NULL)
      AND (x.content_sha256 IS NULL OR x.content_sha256=v.release_receipt->>'pdfHash')
      AND (x.file_size_bytes IS NULL OR x.file_size_bytes BETWEEN 5 AND 1999999)))`;

/** Restore only the release-pinned bytes. Never issue a new approval, change a
 * ticket, or overwrite a stored file. The normal queue decision runs again. */
export async function recoverMissingApprovedPdf(route: Route) {
  if (!stagedResumePdfWritesEnabled()) return "storage_unavailable";
  const select = `${route.decision}, eligible AS (${source})
    SELECT application_id,version_id,export_id,existing,content,pdf_hash,content_hash,size,pin,evidence_pdf FROM eligible`;
  const current = await queryOne<Source>(select, route.params);
  if (!current) return "missing_proof";
  const contentHash = await sha256Hex(canonicalContent(current.content));
  if (current.content_hash !== null && contentHash !== current.content_hash) return "content_changed";
  const { getStudioApprovalPdf } = await import("./studioResumePdf");
  const pdf = await (current.evidence_pdf ? renderEvidenceReleasePdf(current.content, 2)
    : getStudioApprovalPdf(current.version_id, current.content)).catch(() => null);
  if (!pdf || ("passed" in pdf ? !pdf.passed : !pdf.metrics.identityVerified) ||
      pdf.metrics.horizontalOverflow || !(pdf.metrics.pageCount > 0)) return "render_failed";
  if (pdf.contentHash !== contentHash || pdf.pdfHash !== current.pdf_hash ||
    pdf.bytes.byteLength < 5 || pdf.bytes.byteLength > 1_999_999 ||
    (current.size !== null && Number(current.size) !== pdf.bytes.byteLength) ||
    new TextDecoder().decode(pdf.bytes.subarray(0, 5)) !== "%PDF-" ||
    await sha256Hex(pdf.bytes) !== current.pdf_hash) return "pdf_changed";

  const key = `approved-resumes/${current.application_id}/${current.version_id}/${pdf.pdfHash}/${crypto.randomUUID()}.pdf`;
  try {
    await saveTemporaryResumePdf(key, pdf.bytes, pdf.pdfHash);
    const stored = await readTemporaryResumePdf(key, pdf.pdfHash);
    if (stored.byteLength !== pdf.bytes.byteLength || await sha256Hex(stored) !== current.pdf_hash) {
      await removeTemporaryResumePdf(key);
      return "storage_unavailable";
    }
  } catch {
    // No export has been linked yet. The staging sweeper handles ambiguous writes.
    return "storage_unavailable";
  }
  const values = [...route.params];
  const pin = "$" + values.push(current.pin), path = "$" + values.push(key);
  const size = "$" + values.push(pdf.bytes.byteLength), provider = "$" + values.push(TEMPORARY_RESUME_PDF_PROVIDER);
  const write = current.existing ? `
    UPDATE application_resume_exports x SET content_sha256=s.pdf_hash,file_size_bytes=${size},
      file_path=${path},storage_provider=${provider},pdf_archive_state='pending',updated_at=now(),
      candidate_name_snapshot=coalesce(x.candidate_name_snapshot,s.name),
      company_name_snapshot=coalesce(x.company_name_snapshot,s.company),job_title_snapshot=coalesce(x.job_title_snapshot,s.title)
    FROM locked s WHERE x.id=s.export_id::uuid AND x.application_id=s.application_id AND x.resume_version_id=s.version_id
      AND to_jsonb(x)=s.prior_export AND x.status='created' AND x.export_type='pdf'
      AND (x.content_sha256 IS NULL OR x.content_sha256=s.pdf_hash)
      AND (x.file_size_bytes IS NULL OR x.file_size_bytes=${size})
      AND NOT EXISTS (SELECT 1 FROM application_resume_pdf_archive_jobs q WHERE q.export_id=x.id)
    RETURNING x.id` : `
    INSERT INTO application_resume_exports (id,application_id,resume_version_id,export_type,file_name,file_path,
      storage_provider,file_size_bytes,status,content_sha256,created_by,candidate_name_snapshot,company_name_snapshot,
      job_title_snapshot,pdf_archive_state,updated_at)
    SELECT export_id::uuid,application_id,version_id,'pdf','Approved resume.pdf',${path},${provider},${size},
      'created',pdf_hash,$2,name,company,title,'pending',now() FROM locked
    ON CONFLICT DO NOTHING RETURNING id`;
  // A network error can occur even after commit. Only remove an unreferenced
  // object on a definite miss. The normal staging sweeper handles uncertainty.
  const published = await queryOne(`${route.decision}, checked AS MATERIALIZED (
      ${source} FOR UPDATE OF a,v
    ), locked AS (SELECT * FROM checked WHERE pin=${pin}), written AS (${write})
    INSERT INTO application_resume_pdf_archive_jobs (export_id,temporary_key,state)
    SELECT id,${path},'pending' FROM written RETURNING export_id`, values);
  if (!published) await removeTemporaryResumePdf(key);
  return published ? "recovered" : "ticket_changed";
}
