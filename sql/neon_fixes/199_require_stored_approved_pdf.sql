-- Tighten migration 143's existing stage trigger without changing any tickets.
-- It can check the approval binding and storage reference. The publishing and
-- download services verify the actual bytes against the same checksum.
CREATE OR REPLACE FUNCTION public.require_approved_evidence_resume() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(NEW.application_stage, NEW.ae_stage) IN ('ready_for_application', 'applied')
    AND (COALESCE(NEW.application_stage, NEW.ae_stage) IS DISTINCT FROM COALESCE(OLD.application_stage, OLD.ae_stage)
      OR NEW.applied_at IS DISTINCT FROM OLD.applied_at)
    AND EXISTS (
      SELECT 1 FROM public.application_ai_workflows w WHERE w.id = NEW.ai_workflow_id
        AND w.config_snapshot->>'pipelineVariant' = 'resume_evidence_v2'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.application_resume_versions v
      JOIN public.application_ai_workflows w ON w.id = v.workflow_id AND w.application_id = NEW.id
      JOIN public.application_resume_exports x ON x.id = CASE
        WHEN v.release_receipt->>'exportId' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        THEN (v.release_receipt->>'exportId')::uuid END
        AND x.resume_version_id = v.id AND x.application_id = NEW.id
        AND x.status = 'created' AND x.export_type = 'pdf'
        AND x.content_sha256 = v.release_receipt->>'pdfHash'
        AND x.content_sha256 ~ '^[a-f0-9]{64}$' AND x.file_size_bytes >= 8
        AND ((x.storage_provider = 'sharepoint' AND x.storage_url ~ '^https://[^[:space:]]+$')
          OR (x.storage_provider IN ('approved_pdf_staging','r2') AND x.file_path ~ '[^[:space:]]'))
      WHERE v.id = NEW.tailored_resume_version_id AND v.workflow_id = NEW.ai_workflow_id
        AND v.application_id = NEW.id AND v.candidate_id = NEW.candidate_id AND v.job_id = NEW.job_id
        AND v.status = 'approved'
        AND CASE
          WHEN v.release_receipt->>'command' = 'P29' THEN
            v.release_receipt->>'contentHash' ~ '^[a-f0-9]{64}$'
            AND v.release_receipt->>'revision' = v.id::text || ':' || (v.release_receipt->>'contentHash')
          -- Older Studio receipts predate revision pins. An edit invalidates the receipt in 143.
          WHEN NOT (v.release_receipt ? 'revision') THEN true
          ELSE v.release_receipt->>'revision' = v.id::text || ':' || encode(sha256(convert_to(
            jsonb_build_array(v.content, v.formatting, v.generated_text)::text, 'UTF8')), 'hex')
        END
    ) THEN
    RAISE EXCEPTION 'Approve and validate the current resume PDF before moving this application forward'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
