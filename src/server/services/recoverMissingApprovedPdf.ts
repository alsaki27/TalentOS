import { canonicalContent, renderEvidenceReleasePdf } from "@/lib/ai/application-agents/resumeReleasePdf";
import { RESUME_EVIDENCE_VARIANT } from "@/lib/ai/application-agents/workflowStages";
import { sha256Hex } from "@/lib/sha256";
import { queryOne, sql } from "@/server/db/neon";
import {
  readTemporaryResumePdf, removeTemporaryResumePdf, saveTemporaryResumePdf, stagedResumePdfWritesEnabled,
  TEMPORARY_RESUME_PDF_PROVIDER,
} from "@/server/storage/approvedResumePdfStorage";
import { savedStudioResumeRevisionSql } from "./approvedStudioPdfRecovery";
import { p29ContentHash } from "./p29ResumeReceipt";

// The caller supplies its own read-only decision CTE, including the current
// reset ID/time or retry evidence. Never let a stale staff action publish a PDF.
type Route = { decision: string; params: unknown[]; reprint?: boolean };
type Source = {
  application_id: string; version_id: string; export_id: string; existing: boolean;
  content: unknown; pdf_hash: string; content_hash: string | null; size: number | null; pin: string;
  evidence_pdf: boolean; p29: boolean;
};

// Older exports can lack Studio metadata. Their independently recorded human
// review, evidence document and original export must all agree. An explicit
// hash or revision conflict is never treated as missing metadata.
const revision = savedStudioResumeRevisionSql();
const uuid = "'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'";
const timestamp = "'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'";
export const approvedPdfDiagnosticMessages = {
  receipt_missing: "The selected résumé has no release receipt with an export ID and PDF checksum.",
  receipt_invalid: "The saved release receipt contains an invalid export, checksum or approval field.",
  version_mismatch: "The selected résumé does not match the approved version, workflow, candidate or job required for this ticket.",
  revision_mismatch: "The release revision does not match the exact résumé captured at review.",
  revision_wrong_version: "The receipt revision identifies a different résumé version.",
  revision_nonstandard: "The receipt uses a revision format that cannot be verified against the reviewed résumé.",
  p29_evidence: "The P29 approval, version, export creator or one-page release checks could not be verified.",
  p29_original_needed: "The reviewed P29 résumé matches. Studio could not reproduce the exact approved PDF. Restore the original P29 export.",
  reprint_not_eligible: "A separate print requires a verified original P29 release and its current Ready snapshot.",
  reprint_identity: "The saved résumé name does not match the candidate on this application.",
  reprint_layout: "Studio could not verify the candidate on one A4 page without overflow.",
  reprint_failed: "Studio could not produce a verified PDF from the approved résumé.",
  ready_history_unavailable: "TalentOS cannot read the review snapshot and edit history needed to verify this revision.",
  ready_capture_missing: "The latest queue review has no complete résumé snapshot for this ticket.",
  ready_version_mismatch: "The review snapshot belongs to a different ticket, candidate, job, workflow or résumé version.",
  ready_values_changed: "The saved résumé content, formatting or text differs from the copy captured at review.",
  ready_audit_changed: "The résumé edit history records a change at or after review.",
  approval_actor_missing: "The release or review is missing its recorded approver.",
  approval_actor_invalid: "The release receipt does not contain a valid reviewer identifier.",
  approval_actor_mismatch: "The ticket, review snapshot and release receipt do not identify the same reviewer.",
  approval_time_missing: "The release or review is missing a valid approval time.",
  release_hash_missing: "The release receipt lacks the saved résumé content checksum required to verify this revision.",
  export_hash_missing: "The original export has no recorded PDF checksum.",
  export_size_missing: "The original export has no recorded PDF size.",
  refresh_incomplete: "The selected résumé has a pending or blocked PDF refresh.",
  export_missing: "The export named in the receipt is missing and could not be restored from the saved evidence.",
  export_mismatch: "The export record does not match the approved ticket, version, PDF checksum or file requirements.",
  archive_conflict: "An archive record or storage location already exists for this export. Recovery did not replace it.",
  review_unverified: "The saved review cannot be linked to this exact résumé version.",
  artifact_missing: "Neither the receipt nor the release evidence verifies the saved résumé content for this PDF.",
};
type Diagnostic = keyof typeof approvedPdfDiagnosticMessages;
type Verification = "release" | "legacy" | "ready";
const exportJoin = (required = false) => `${required ? "JOIN" : "LEFT JOIN"} application_resume_exports x ON x.id=CASE WHEN v.release_receipt->>'exportId' ~ ${uuid}
    THEN (v.release_receipt->>'exportId')::uuid END`;
const target = `(EXISTS (SELECT 1 FROM target_jobs t WHERE t.id=v.target_job_id AND t.candidate_id=c.id AND t.job_id=j.id)
      OR (v.target_job_id=j.id AND NOT EXISTS (SELECT 1 FROM target_jobs t WHERE t.id=v.target_job_id)))`;
const storageConflict = `(EXISTS (SELECT 1 FROM application_resume_pdf_archive_jobs q WHERE q.export_id=x.id)
      OR (coalesce(x.storage_provider,'')='sharepoint' AND nullif(btrim(x.storage_url),'') IS NOT NULL)
      OR (coalesce(x.storage_provider,'') IN ('r2','${TEMPORARY_RESUME_PDF_PROVIDER}') AND nullif(btrim(x.file_path),'') IS NOT NULL))`;
// The legacy approval route recorded the review before printing, then set
// updated_at as it saved the receipt. The edit audit, unlike updated_at, only
// changes on creation or edits. Check the latest actual snapshot against the
// exact reviewer and the entire saved revision. Never pick an older match.
const legacyReview = `(NOT (v.release_receipt ? 'revision') AND NOT (v.release_receipt ? 'approvedAt')
    AND v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$'
    AND EXISTS (
      SELECT FROM (VALUES (a.ae_reviewed_by_user_id,a.ae_reviewed_at),
        (a.reviewed_by_user_id,CASE WHEN a.review_status='approved' THEN a.reviewed_at END)) r(reviewer,reviewed_at)
      JOIN LATERAL (
        SELECT * FROM application_resume_edit_events edit WHERE edit.resume_version_id=v.id
        ORDER BY edit.created_at DESC,edit.id DESC LIMIT 1
      ) e ON e.created_at<=r.reviewed_at
      WHERE r.reviewer::text=v.release_receipt->>'approvedBy' AND r.reviewed_at<v.updated_at
        AND r.reviewed_at=greatest(a.ae_reviewed_at,CASE WHEN a.review_status='approved' THEN a.reviewed_at END)
        AND e.application_id=a.id AND e.workflow_id=w.id AND e.candidate_id=c.id AND e.job_id=j.id
        AND e.after_content=v.content AND e.after_formatting IS NOT DISTINCT FROM v.formatting
        AND e.after_generated_text IS NOT DISTINCT FROM v.generated_text
    ))`;
const evidenceProof = `proof.ready AND proof.document=v.content
    AND proof.validation->>'exportReady'='true' AND proof.validation->>'textOrderVerified'='true'
    AND proof.validation->>'pdfHash'=x.content_sha256
    AND proof.validation->>'byteLength'=x.file_size_bytes::text
    AND proof.validation->>'contentHash' ~ '^[a-f0-9]{64}$'`;
const proofJoin = `LEFT JOIN LATERAL (
    SELECT artifact.data->'documentValidation' AS validation,artifact.data->'studioDocument' AS document,
      artifact.data->>'exportReady'='true' AS ready
    FROM application_ai_stage_runs sr JOIN application_ai_artifacts artifact ON artifact.id=sr.output_artifact_id
      AND artifact.workflow_id=w.id AND artifact.automation_id=sr.automation_id
    WHERE sr.workflow_id=w.id AND sr.automation_id='application_release_editor' AND sr.status='success'
      AND sr.attempt_number>coalesce((w.config_snapshot->'resumeReplayThrough'->>sr.sequence_number::text)::integer,0)
    ORDER BY sr.attempt_number DESC LIMIT 1
  ) proof ON true`;
// Look up the actual latest transition before checking eligibility. Filtering
// by stage, reviewer or résumé first could silently select a superseded event.
const readyJoin = `LEFT JOIN LATERAL (
    SELECT h.id,h.source,h.to_stage,h.changed_at,h.changed_by_user_id,
      lead(h.changed_at) OVER (ORDER BY h.changed_at DESC,h.id DESC) AS previous_at
    FROM application_stage_history h WHERE h.application_id=a.id
    ORDER BY h.changed_at DESC,h.id DESC LIMIT 1
  ) history ON true
  LEFT JOIN application_resume_ready_snapshots snap ON snap.stage_history_id=history.id`;
const reviewedDigest = `encode(sha256(convert_to(
  jsonb_build_array(snap.resume_content,snap.resume_formatting,snap.generated_text)::text,'UTF8')),'hex')`;
const receiptRevision = `(v.release_receipt->>'revision')`;
const uuidPattern = "[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const standardRevision = `${receiptRevision} ~* '^${uuidPattern}:[a-f0-9]{64}$'`;
// P29's revision is the version ID followed by its Python document checksum.
// Its résumé approval is the AE's Ready transition. A later, separate ticket
// review must still be approved, but it need not be by the PDF's author.
const isP29 = `coalesce(v.release_receipt->>'command'='P29',false)`;
const p29Evidence = `(${receiptRevision}=v.id::text||':'||(v.release_receipt->>'contentHash')
    AND v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$'
    AND v.release_receipt @> '{"automaticRefresh":false,"metrics":{"pageCount":1,"pageFormat":"a4","identityVerified":true,"horizontalOverflow":false}}'
    AND x.created_by=snap.reviewer_user_id AND a.ae_reviewed_by_user_id=snap.reviewer_user_id
    AND abs(extract(epoch FROM a.ae_reviewed_at-history.changed_at))<1
    AND (a.review_status='not_required' OR (a.review_status='approved' AND a.reviewed_by_user_id IS NOT NULL
      AND a.reviewed_at>=a.ae_reviewed_at)))`;
const wrongVersion = `EXISTS (SELECT FROM regexp_matches(lower(${receiptRevision}),'(${uuidPattern})','g') ids
    WHERE ids[1]<>v.id::text)`;
// PostgreSQL considers JSON 1 and 1.00 equal, but the official revision hashes
// their different text representations. Require its *original* digest from
// the immutable snapshot. A foreign revision label carries no approval weight.
const readyIssue = `CASE
    WHEN ${wrongVersion} THEN 'revision_wrong_version'
    WHEN x.id IS NULL THEN 'export_missing'
    WHEN x.content_sha256 IS NULL THEN 'export_hash_missing'
    WHEN x.file_size_bytes IS NULL THEN 'export_size_missing'
    WHEN v.release_receipt->>'approvedBy' IS NULL THEN 'approval_actor_missing'
    WHEN v.release_receipt->>'approvedAt' IS NULL THEN 'approval_time_missing'
    WHEN v.release_receipt->>'contentHash' IS NULL THEN 'release_hash_missing'
    WHEN history.id IS NULL OR history.source IS DISTINCT FROM 'queue'
      OR history.to_stage IS DISTINCT FROM 'ready_for_application' OR history.previous_at=history.changed_at
      OR snap.capture_status IS DISTINCT FROM 'captured' OR snap.resume_content IS NULL
      OR snap.captured_at IS DISTINCT FROM history.changed_at THEN 'ready_capture_missing'
    WHEN (snap.application_id=a.id AND snap.candidate_id=c.id AND snap.job_id=j.id
      AND snap.workflow_id=w.id AND snap.resume_version_id=v.id) IS NOT TRUE THEN 'ready_version_mismatch'
    WHEN snap.reviewer_user_id IS NULL OR history.changed_by_user_id IS NULL OR
      (a.ae_reviewed_by_user_id IS NULL AND (a.review_status<>'approved' OR a.reviewed_by_user_id IS NULL))
      THEN 'approval_actor_missing'
    WHEN greatest(a.ae_reviewed_at,CASE WHEN a.review_status='approved' THEN a.reviewed_at END) IS NULL
      THEN 'approval_time_missing'
    WHEN ${isP29} AND ${p29Evidence} IS NOT TRUE THEN 'p29_evidence'
    WHEN (history.changed_by_user_id=snap.reviewer_user_id
      AND snap.reviewer_user_id::text=v.release_receipt->>'approvedBy'
      AND (${isP29} OR EXISTS (SELECT FROM (VALUES (a.ae_reviewed_by_user_id,a.ae_reviewed_at),
        (a.reviewed_by_user_id,CASE WHEN a.review_status='approved' THEN a.reviewed_at END)) r(reviewer,reviewed_at)
        WHERE r.reviewer=snap.reviewer_user_id
          AND r.reviewed_at=greatest(a.ae_reviewed_at,CASE WHEN a.review_status='approved' THEN a.reviewed_at END))))
      IS NOT TRUE THEN 'approval_actor_mismatch'
    WHEN EXISTS (SELECT FROM application_resume_edit_events edit WHERE edit.resume_version_id=v.id
      AND (edit.created_at>snap.captured_at OR (edit.created_at=snap.captured_at
        AND (edit.after_content IS DISTINCT FROM snap.resume_content OR edit.after_formatting IS DISTINCT FROM snap.resume_formatting
          OR edit.after_generated_text IS DISTINCT FROM snap.generated_text)))) THEN 'ready_audit_changed'
    WHEN snap.resume_content IS DISTINCT FROM v.content OR snap.resume_formatting IS DISTINCT FROM v.formatting
      OR snap.generated_text IS DISTINCT FROM v.generated_text THEN 'ready_values_changed'
    WHEN NOT ${isP29} AND ${standardRevision} AND lower(${receiptRevision})<>(v.id::text||':'||${reviewedDigest}) THEN 'revision_mismatch'
    WHEN NOT (${standardRevision}) AND (
      jsonb_typeof(v.release_receipt->'revision')<>'string' OR ${receiptRevision} !~ '^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,190}$'
      OR ${receiptRevision} ~* '${uuidPattern}:'
      OR EXISTS (SELECT FROM regexp_matches(lower(${receiptRevision}),'[a-f0-9]{64}','g') hash
        WHERE hash[1] NOT IN (${reviewedDigest},v.release_receipt->>'contentHash'))
    ) THEN 'revision_nonstandard'
    ELSE NULL END`;
const source = (mode: Verification = "release", requireExport = false) => `
  SELECT a.id AS application_id, v.id AS version_id, v.content, c.name, j.company, j.title,
    ${mode === "ready" ? "snap.resume_content, snap.resume_formatting, snap.generated_text," : ""}
    v.release_receipt->>'exportId' AS export_id, v.release_receipt->>'pdfHash' AS pdf_hash,
    coalesce(v.release_receipt->>'contentHash',CASE WHEN ${evidenceProof}
      THEN proof.validation->>'contentHash' END) AS content_hash,
    (${evidenceProof}) AS evidence_pdf, ${isP29} AS p29, x.id IS NOT NULL AS existing, x.file_size_bytes AS size, to_jsonb(x) AS prior_export,
    ${mode === "ready" ? readyIssue : "NULL::text"} AS issue, v.release_receipt->>'approvedAt' AS approved_at,
    encode(sha256(convert_to(jsonb_build_array(v.id,v.workflow_id,v.candidate_id,v.job_id,v.target_job_id,
      ${revision},v.release_receipt,v.updated_at,a.review_status,a.ae_reviewed_by_user_id,a.ae_reviewed_at,
      a.reviewed_by_user_id,a.reviewed_at,proof.validation,proof.ready,proof.document=v.content,
      ${mode === "ready" ? `history.id,snap.id,snap.captured_at,snap.reviewer_user_id,${reviewedDigest},` : ""}
      c.name,j.company,j.title,to_jsonb(x))::text,'UTF8')),'hex') AS pin
  FROM decision d JOIN applications a ON a.id=d.id
  JOIN profiles operator ON operator.user_id=$2 AND operator.is_active
  JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
  JOIN application_ai_workflows w ON w.id=a.ai_workflow_id AND w.application_id=a.id
    AND w.status='completed'
  JOIN application_resume_versions v ON v.id=a.tailored_resume_version_id AND v.application_id=a.id
    AND v.workflow_id=w.id AND v.candidate_id=c.id AND v.job_id=j.id AND v.status='approved'
  ${exportJoin(requireExport)}
  ${proofJoin}
  ${mode === "ready" ? readyJoin : ""}
  WHERE d.ats AND d.reason='approved_pdf_unavailable'
    AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
    AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
    AND ${target}
    AND w.config_snapshot->>'pipelineVariant'='${RESUME_EVIDENCE_VARIANT}'
    AND coalesce(v.pdf_refresh_state,'') NOT IN ('pending','blocked')
    AND jsonb_typeof(v.content)='object'
    AND v.release_receipt->>'exportId' ~ ${uuid}
    AND v.release_receipt->>'pdfHash' ~ '^[a-f0-9]{64}$'
    AND (v.release_receipt->>'approvedBy' IS NULL OR v.release_receipt->>'approvedBy' ~* ${uuid})
    AND (v.release_receipt->>'approvedAt' IS NULL OR v.release_receipt->>'approvedAt' ~ ${timestamp})
    AND ${mode === "ready" ? `(${isP29} OR ${receiptRevision}<>(${revision}))` : `NOT ${isP29} AND (${receiptRevision}=(${revision}) OR ${receiptRevision} IS NULL)`}
    AND ((v.release_receipt->>'approvedBy' IS NOT NULL AND v.release_receipt->>'approvedAt' IS NOT NULL
          AND v.release_receipt->>'revision' IS NOT NULL
          AND v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$')
      OR (x.content_sha256=v.release_receipt->>'pdfHash' AND x.file_size_bytes BETWEEN 5 AND 1999999
          AND ((a.ae_reviewed_by_user_id IS NOT NULL AND a.ae_reviewed_at>=v.updated_at)
            OR (a.review_status='approved' AND a.reviewed_by_user_id IS NOT NULL AND a.reviewed_at>=v.updated_at)
            ${mode === "legacy" ? "OR " + legacyReview : ""})
          AND (v.release_receipt->>'revision' IS NOT NULL
            OR v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$' OR (${evidenceProof}))))
    AND ((x.id IS NULL AND NOT EXISTS (
      SELECT 1 FROM application_resume_exports old WHERE old.application_id=a.id
        AND old.resume_version_id=v.id AND old.export_type='pdf'
    )) OR (x.application_id=a.id AND x.resume_version_id=v.id AND x.status='created' AND x.export_type='pdf'
      AND NOT ${storageConflict}
      AND (x.content_sha256 IS NULL OR x.content_sha256=v.release_receipt->>'pdfHash')
      AND (x.file_size_bytes IS NULL OR x.file_size_bytes BETWEEN 5 AND 1999999)))`;

// This branch cannot furnish a Source or reach a write. Return only a fixed
// category, and only for a current, authorized single-ticket PDF blocker.
const diagnose = `
  SELECT CASE
    WHEN (v.id=a.tailored_resume_version_id AND v.status='approved' AND v.application_id=a.id
      AND v.candidate_id=c.id AND v.job_id=j.id AND v.workflow_id=w.id AND w.application_id=a.id
      AND w.status='completed' AND w.config_snapshot->>'pipelineVariant'='${RESUME_EVIDENCE_VARIANT}' AND ${target})
      IS NOT TRUE THEN 'version_mismatch'
    WHEN v.pdf_refresh_state IN ('pending','blocked') THEN 'refresh_incomplete'
    WHEN v.release_receipt->>'exportId' IS NULL OR v.release_receipt->>'pdfHash' IS NULL THEN 'receipt_missing'
    WHEN v.release_receipt->>'approvedBy' !~* ${uuid} THEN 'approval_actor_invalid'
    WHEN v.release_receipt->>'approvedAt' !~ ${timestamp} THEN 'approval_time_missing'
    WHEN v.release_receipt->>'exportId' !~ ${uuid} OR v.release_receipt->>'pdfHash' !~ '^[a-f0-9]{64}$'
      OR v.release_receipt->>'contentHash' !~ '^[a-f0-9]{64}$' THEN 'receipt_invalid'
    WHEN ${receiptRevision}<>(${revision}) AND ${wrongVersion} THEN 'revision_wrong_version'
    WHEN x.id IS NULL THEN 'export_missing'
    WHEN x.content_sha256 IS NULL THEN 'export_hash_missing'
    WHEN x.file_size_bytes IS NULL THEN 'export_size_missing'
    WHEN (x.application_id=a.id AND x.resume_version_id=v.id AND x.status='created' AND x.export_type='pdf'
      AND x.content_sha256=v.release_receipt->>'pdfHash' AND x.file_size_bytes BETWEEN 5 AND 1999999) IS NOT TRUE
      THEN 'export_mismatch'
    WHEN ${storageConflict} THEN 'archive_conflict'
    WHEN ${isP29} OR ${receiptRevision}<>(${revision}) THEN CASE
      WHEN v.release_receipt->>'approvedBy' IS NULL THEN 'approval_actor_missing'
      WHEN v.release_receipt->>'approvedAt' IS NULL THEN 'approval_time_missing'
      WHEN v.release_receipt->>'contentHash' IS NULL THEN 'release_hash_missing'
      WHEN (has_table_privilege(to_regclass('application_stage_history'),'SELECT')
        AND has_table_privilege(to_regclass('application_resume_ready_snapshots'),'SELECT')
        AND has_table_privilege(to_regclass('application_resume_edit_events'),'SELECT')) IS NOT TRUE
        THEN 'ready_history_unavailable'
      ELSE 'check_ready_review' END
    WHEN jsonb_typeof(v.content) IS DISTINCT FROM 'object'
      OR (v.release_receipt->>'revision' IS NULL AND v.release_receipt->>'contentHash' IS NULL
        AND (${evidenceProof}) IS NOT TRUE)
      THEN 'artifact_missing'
    WHEN NOT (v.release_receipt ? 'revision') AND NOT (v.release_receipt ? 'approvedAt')
      AND v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$' AND v.release_receipt->>'approvedBy' ~* ${uuid}
      AND has_table_privilege(to_regclass('application_resume_edit_events'),'SELECT')
      THEN 'check_legacy_review'
    ELSE 'review_unverified' END AS issue
  FROM decision d JOIN profiles operator ON operator.user_id=$2 AND operator.is_active
  JOIN applications a ON a.id=d.id JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
  LEFT JOIN application_ai_workflows w ON w.id=a.ai_workflow_id
  LEFT JOIN application_resume_versions v ON v.id=a.tailored_resume_version_id
  ${exportJoin()}
  ${proofJoin}
  WHERE d.ats AND d.reason='approved_pdf_unavailable' AND NOT EXISTS (SELECT FROM eligible)
    AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
    AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))`;

function matchingIdentity(content: unknown, name: unknown) {
  const normalize = (value: unknown) => typeof value === "string"
    ? value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
  const document = content as { header?: { fullName?: unknown }; personalInfo?: { fullName?: unknown } };
  const expected = normalize(name);
  // Match the same name field Studio prints. Reject a conflicting second identity.
  const actual = (document.personalInfo ?? document.header)?.fullName;
  return /\p{L}/u.test(expected) && normalize(actual) === expected &&
    (document.header?.fullName === undefined || normalize(document.header.fullName) === expected);
}

/** Ordinary recovery only restores the release-pinned bytes. An explicit P29
 * reprint can bind a separate Studio export to the same approved version. */
export async function recoverMissingApprovedPdf(route: Route) {
  if (!stagedResumePdfWritesEnabled()) return "storage_unavailable";
  const select = `${route.decision}, eligible AS MATERIALIZED (${source()}), diagnosis AS (${diagnose})
    SELECT application_id,version_id,export_id,existing,content,pdf_hash,content_hash,size,pin,evidence_pdf,p29,NULL::text AS issue
    FROM eligible UNION ALL SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,issue FROM diagnosis`;
  const result = await queryOne<(Source & {issue:null}) | {issue:Diagnostic | "check_legacy_review" | "check_ready_review"}>(select, route.params);
  if (!result) return "missing_proof";
  if (result.issue !== null && result.issue !== "check_legacy_review" && result.issue !== "check_ready_review") return result.issue;
  // Do not reference the optional audit table in the main recovery statement.
  const mode: Verification = result.issue === "check_ready_review" ? "ready" : result.issue === "check_legacy_review" ? "legacy" : "release";
  const current = result.issue === null ? result : await queryOne<Source & {issue:Diagnostic|null;approved_at:string;name:string}>(`
    ${route.decision}, checked AS MATERIALIZED (${source(mode)})
    SELECT application_id,version_id,export_id,existing,CASE WHEN issue IS NULL THEN content END AS content,
      pdf_hash,content_hash,size,pin,evidence_pdf,p29,issue,approved_at,name FROM checked`, route.params);
  if (!current) return "review_unverified";
  if (current.issue !== null) return current.issue;
  if (mode === "ready" && (!("approved_at" in current) || !Number.isFinite(Date.parse(current.approved_at)))) {
    return "approval_time_missing";
  }
  const reprint = route.reprint === true;
  if (reprint && (mode !== "ready" || !current.p29 || !current.existing || current.size === null)) return "reprint_not_eligible";
  const contentHash = await sha256Hex(canonicalContent(current.content));
  if (current.p29) {
    if (mode !== "ready" || !current.content_hash || await p29ContentHash(current.content) !== current.content_hash) return "content_changed";
  } else if (current.content_hash !== null && contentHash !== current.content_hash) return "content_changed";
  if (reprint && !matchingIdentity(current.content, "name" in current ? current.name : null)) return "reprint_identity";
  const { getStudioApprovalPdf } = await import("./studioResumePdf");
  const pdf = await (!reprint && current.evidence_pdf ? renderEvidenceReleasePdf(current.content, 2)
    : getStudioApprovalPdf(current.version_id, current.content)).catch(() => null);
  if (reprint) {
    if (!pdf || "passed" in pdf) return "reprint_failed";
    if (pdf.metrics.identityVerified !== true || pdf.metrics.horizontalOverflow !== false ||
      pdf.metrics.pageCount !== 1 || pdf.metrics.pageFormat !== "a4") return "reprint_layout";
  }
  if (!pdf || ("passed" in pdf ? !pdf.passed : !pdf.metrics.identityVerified) ||
      pdf.metrics.horizontalOverflow || !(pdf.metrics.pageCount > 0) ||
      (current.p29 && pdf.metrics.pageCount !== 1)) return current.p29 ? "p29_original_needed" : "render_failed";
  const separate = reprint && pdf.pdfHash !== current.pdf_hash;
  if (pdf.contentHash !== contentHash || (!reprint && pdf.pdfHash !== current.pdf_hash) ||
    pdf.bytes.byteLength < 5 || pdf.bytes.byteLength > 1_999_999 ||
    (!separate && current.size !== null && Number(current.size) !== pdf.bytes.byteLength) ||
    new TextDecoder().decode(pdf.bytes.subarray(0, 5)) !== "%PDF-" ||
    await sha256Hex(pdf.bytes) !== pdf.pdfHash) return reprint ? "reprint_failed" : current.p29 ? "p29_original_needed" : "pdf_changed";

  const key = `approved-resumes/${current.application_id}/${current.version_id}/${pdf.pdfHash}/${crypto.randomUUID()}.pdf`;
  try {
    await saveTemporaryResumePdf(key, pdf.bytes, pdf.pdfHash);
    const stored = await readTemporaryResumePdf(key, pdf.pdfHash);
    if (stored.byteLength !== pdf.bytes.byteLength || await sha256Hex(stored) !== pdf.pdfHash) {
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
  if (separate) {
    const exportId = "$" + values.push(crypto.randomUUID()), hash = "$" + values.push(pdf.pdfHash);
    const canonical = "$" + values.push(contentHash), metrics = "$" + values.push(JSON.stringify(pdf.metrics));
    // Lock before running the decision again so that an archive or edit
    // committed while waiting for a lock is visible to the second statement.
    // No writes are made when the source has changed. A conflicting insert
    // must roll the entire transaction back, including the new binding.
    const db = sql();
    const [, published] = await db.transaction<{ export_id: string }[]>([
      db.query(`SELECT a.id FROM applications a
        JOIN application_resume_versions v ON v.id=a.tailored_resume_version_id AND v.application_id=a.id
        JOIN application_resume_exports x ON x.resume_version_id=v.id AND x.application_id=a.id
        WHERE a.id=$1 AND v.id=$2 AND x.id=$3 FOR UPDATE OF a,v,x`,
      [current.application_id,current.version_id,current.export_id]),
      db.query(`${route.decision}, checked AS MATERIALIZED (
          ${source("ready",true)} FOR UPDATE OF a,v,x
        ), locked AS (
          SELECT * FROM checked s WHERE s.p29 AND s.issue IS NULL AND s.pin=${pin}
            AND NOT EXISTS (SELECT FROM application_resume_exports other WHERE other.application_id=s.application_id
              AND other.resume_version_id=s.version_id AND other.export_type='pdf'
              AND other.status<>'deleted' AND other.content_sha256=${hash}::text)
        ), rebound AS (
          UPDATE application_resume_versions v SET release_receipt=jsonb_build_object(
            'originalReceipt',v.release_receipt,'command','StudioP29Reprint','automaticRefresh',false,
            'reprintedAt',now(),'reprintedBy',$2::uuid,'approvedBy',v.release_receipt->'approvedBy',
            'approvedAt',v.release_receipt->'approvedAt','revision',${revision},'contentHash',${canonical}::text,
            'exportId',${exportId}::uuid,'pdfHash',${hash}::text,'byteLength',${size}::integer,'metrics',${metrics}::jsonb)
          FROM locked s WHERE v.id=s.version_id
          RETURNING v.id
        ), written AS (
          INSERT INTO application_resume_exports (id,application_id,resume_version_id,export_type,file_name,file_path,
            storage_provider,file_size_bytes,status,content_sha256,created_by,candidate_name_snapshot,company_name_snapshot,
            job_title_snapshot,pdf_archive_state,updated_at)
          SELECT ${exportId}::uuid,s.application_id,s.version_id,'pdf','Approved resume.pdf',${path},${provider},${size},
            'created',${hash},$2,s.name,s.company,s.title,'pending',now()
          FROM locked s JOIN rebound r ON r.id=s.version_id RETURNING id
        )
        INSERT INTO application_resume_pdf_archive_jobs (export_id,temporary_key,state)
        SELECT id,${path},'pending' FROM written RETURNING export_id`, values),
    ]);
    if (!published.length) await removeTemporaryResumePdf(key);
    return published.length ? "recovered" : "ticket_changed";
  }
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
  // A JSON round trip can turn 1.00 into 1. After exact byte recovery, put
  // back only the reviewed numeric precision. No JSON value or receipt may
  // change. This keeps the normal strict revision check on every later read.
  const restoreScale = mode === "ready" && !current.p29 ? `, restored_scale AS (
    UPDATE application_resume_versions v
      SET content=s.resume_content, formatting=s.resume_formatting
    FROM locked s JOIN written x ON x.id=s.export_id::uuid
    WHERE v.id=s.version_id AND v.application_id=s.application_id
      AND v.content IS NOT DISTINCT FROM s.resume_content
      AND v.formatting IS NOT DISTINCT FROM s.resume_formatting
      AND v.generated_text IS NOT DISTINCT FROM s.generated_text
      AND ${receiptRevision}=v.id::text||':'||encode(sha256(convert_to(
        jsonb_build_array(s.resume_content,s.resume_formatting,s.generated_text)::text,'UTF8')),'hex')
      AND ${receiptRevision}<>(${revision})
  )` : "";
  // A network error can occur even after commit. Only remove an unreferenced
  // object on a definite miss. The normal staging sweeper handles uncertainty.
  const published = await queryOne(`${route.decision}, checked AS MATERIALIZED (
      ${source(mode)} FOR UPDATE OF a,v
    ), locked AS (SELECT * FROM checked WHERE issue IS NULL AND pin=${pin}), written AS (${write})${restoreScale}
    INSERT INTO application_resume_pdf_archive_jobs (export_id,temporary_key,state)
    SELECT id,${path},'pending' FROM written RETURNING export_id`, values);
  if (!published) await removeTemporaryResumePdf(key);
  return published ? "recovered" : "ticket_changed";
}
