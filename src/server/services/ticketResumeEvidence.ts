import { queryOne } from "@/server/db/neon";
import { savedStudioResumeRevisionSql } from "./approvedStudioPdfRecovery";
import { canonicalContent } from "@/lib/ai/application-agents/resumeReleasePdf";
import { sha256Hex } from "@/lib/sha256";
import { p29ContentHash } from "./p29ResumeReceipt";

// Diagnostic only. A blocked single-ticket staff action can explain which
// source must be restored. Nothing here can authorize or register a file.
type Check = {
  revision: "external" | "different" | "digest" | "same" | "absent";
  snapshot: "absent" | "other" | "different" | "same";
  archive: "absent" | "external" | "local" | "stored" | "mismatch";
  document: unknown;
  expected: string | null;
  size_ok: boolean;
  p29: boolean;
};

export async function ticketResumeEvidence(applicationId: string, actor: string) {
  const c = await queryOne<Check>(`
    SELECT CASE WHEN v.release_receipt->>'revision' IS NULL THEN 'absent'
        WHEN v.release_receipt->>'revision'=(${savedStudioResumeRevisionSql()}) THEN 'same'
        WHEN v.release_receipt->>'revision' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}:[a-f0-9]{64}$' THEN 'external'
        WHEN split_part(v.release_receipt->>'revision',':',1)<>v.id::text THEN 'different'
        ELSE 'digest' END AS revision,
      CASE WHEN s.id IS NULL OR s.capture_status IS DISTINCT FROM 'captured' THEN 'absent'
        WHEN (s.application_id=a.id AND s.resume_version_id=v.id AND s.candidate_id=a.candidate_id
          AND s.job_id=a.job_id AND s.workflow_id=w.id) IS NOT TRUE THEN 'other'
        WHEN s.resume_content=v.content AND s.resume_formatting IS NOT DISTINCT FROM v.formatting
          AND s.generated_text IS NOT DISTINCT FROM v.generated_text THEN 'same' ELSE 'different' END AS snapshot,
      CASE WHEN x.id IS NULL THEN 'absent'
        WHEN (x.status='created' AND x.export_type='pdf' AND x.content_sha256=v.release_receipt->>'pdfHash') IS NOT TRUE THEN 'mismatch'
        WHEN (x.storage_provider='sharepoint' AND nullif(trim(x.storage_url),'') IS NOT NULL)
          OR (x.storage_provider IN ('r2','approved_pdf_staging') AND nullif(trim(x.file_path),'') IS NOT NULL) THEN 'stored'
        WHEN lower(x.storage_provider) LIKE '%local%' OR left(coalesce(x.file_path,''),3) ~ '^[a-zA-Z]:'
          OR left(coalesce(x.storage_url,''),5)='file:' THEN 'local'
        ELSE 'external' END AS archive,
      x.file_size_bytes BETWEEN 5 AND 1999999 AS size_ok,
      v.content AS document,v.release_receipt->>'contentHash' AS expected,
      (v.release_receipt->>'command'='P29' AND v.release_receipt->>'revision'=
        v.id::text||':'||(v.release_receipt->>'contentHash')) AS p29
    FROM applications a
    JOIN profiles operator ON operator.user_id=$2 AND operator.is_active
    JOIN application_ai_workflows w ON w.id=a.ai_workflow_id AND w.application_id=a.id AND w.status='completed'
    JOIN application_resume_versions v ON v.id=a.tailored_resume_version_id AND v.application_id=a.id
      AND v.workflow_id=w.id AND v.candidate_id=a.candidate_id AND v.job_id=a.job_id AND v.status='approved'
    LEFT JOIN application_resume_exports x ON x.id::text=v.release_receipt->>'exportId'
      AND x.application_id=a.id AND x.resume_version_id=v.id
    LEFT JOIN LATERAL (
      SELECT h.id,h.source,h.to_stage FROM application_stage_history h
      WHERE h.application_id=a.id ORDER BY h.changed_at DESC,h.id DESC LIMIT 1
    ) last_stage ON true
    LEFT JOIN application_resume_ready_snapshots s ON s.stage_history_id=last_stage.id
      AND last_stage.source='queue' AND last_stage.to_stage='ready_for_application'
    WHERE a.id=$1 AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
      AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
    `, [applicationId,actor]);
  if (!c) return "";
  const p29Match = !!c.p29 && !!c.expected && await p29ContentHash(c.document)===c.expected;
  const receipt = p29Match ? "The P29 version and content checksum match." : {
    external: "The revision format is external to Studio.", different: "The receipt names a different version.",
    digest: "The version ID matches but its revision checksum differs.", same: "The Studio revision matches.",
    absent: "The approval has no revision."
  }[c.revision];
  const ready = {
    absent: "No Ready snapshot was captured.", other: "The Ready snapshot has a different binding.",
    different: "The saved document differs from the Ready snapshot.", same: "The saved document matches the Ready snapshot."
  }[c.snapshot];
  const archive = {
    absent: "The original export is missing.", local: "The export points to local storage. Restore the original file from the exporting PC.",
    stored: "Check the original archive.", external: "The export has no supported archive location.",
    mismatch: "The stored export cannot be verified against this receipt."
  }[c.archive];
  const content = p29Match ? "" : !c.expected ? "No document checksum is recorded." :
    c.document && await sha256Hex(canonicalContent(c.document)) === c.expected
      ? "The content checksum matches." : "The Studio content checksum differs.";
  return [receipt, ready, content, archive, c.archive !== "absent" && !c.size_ok ? "File size unverified." : ""]
    .filter(Boolean).join(" ");
}
