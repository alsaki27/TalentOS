-- A Studio edit cancels the PDF approval. The automatic re-approval only ran for Ready for AE
-- Application and Applied, so a ticket edited in the Muse or AE queue got stuck.
CREATE OR REPLACE FUNCTION queue_saved_resume_pdf_refresh() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_source IS DISTINCT FROM 'human_falood_studio_save'
    OR NEW.updated_by_user_id IS NULL
    OR (NEW.content IS NOT DISTINCT FROM OLD.content
      AND NEW.formatting IS NOT DISTINCT FROM OLD.formatting
      AND NEW.generated_text IS NOT DISTINCT FROM OLD.generated_text) THEN
    RETURN NEW;
  END IF;

  INSERT INTO application_resume_pdf_refresh_jobs
    (resume_version_id, application_id, workflow_id, revision, editor_id)
  SELECT NEW.id, a.id, w.id, NEW.id::text || ':' ||
    encode(sha256(convert_to(jsonb_build_array(NEW.content, NEW.formatting, NEW.generated_text)::text, 'UTF8')), 'hex'),
    NEW.updated_by_user_id
  FROM applications a JOIN application_ai_workflows w ON w.id = a.ai_workflow_id
  WHERE a.id = NEW.application_id AND a.tailored_resume_version_id = NEW.id AND NEW.workflow_id = w.id
    AND w.status = 'completed' AND w.config_snapshot->>'pipelineVariant' = 'resume_evidence_v2'
    AND COALESCE(a.application_stage, a.ae_stage) IN ('ready_for_application', 'ready_for_muse', 'grunter_apply', 'applied')
    AND a.review_status IS DISTINCT FROM 'changes_requested'
    AND (EXISTS (
      SELECT 1 FROM application_resume_exports x
      WHERE OLD.status = 'approved' AND x.id::text = OLD.release_receipt->>'exportId'
        AND x.application_id = a.id AND x.resume_version_id = NEW.id
        AND x.export_type = 'pdf' AND x.status = 'created'
        AND x.content_sha256 = OLD.release_receipt->>'pdfHash'
    ) OR EXISTS (
      SELECT 1 FROM application_resume_pdf_refresh_jobs r
      WHERE r.resume_version_id = NEW.id AND r.application_id = a.id AND r.workflow_id = w.id
        AND r.state IN ('pending', 'blocked')
    ))
  ON CONFLICT (resume_version_id) DO UPDATE SET
    revision = EXCLUDED.revision, editor_id = EXCLUDED.editor_id, state = 'pending',
    attempts = 0, next_attempt_at = NOW(), last_error = NULL, updated_at = NOW();
  IF FOUND THEN
    UPDATE application_resume_versions SET pdf_refresh_state = 'pending', pdf_refresh_error = NULL WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
