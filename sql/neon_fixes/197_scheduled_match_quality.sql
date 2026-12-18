-- Additive evidence storage for precision-v1. Apply before deploying the PR.
-- Existing candidates/queue items/applications are preserved; missing candidate rules are not enabled.
BEGIN;
ALTER TABLE scheduled_candidate_logging_decisions ADD COLUMN IF NOT EXISTS match_quality jsonb;
ALTER TABLE candidate_job_review_queue ADD COLUMN IF NOT EXISTS match_quality jsonb;
ALTER TABLE scheduled_candidate_logging_candidate_rules ALTER COLUMN is_enabled SET DEFAULT false;
COMMENT ON COLUMN scheduled_candidate_logging_decisions.match_quality IS
  'Versioned admission reasons and exact JD/resume evidence for automated recommendations.';
DO $verify$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN ('scheduled_candidate_logging_decisions','candidate_job_review_queue')
        AND column_name='match_quality' AND data_type='jsonb' AND is_nullable='YES') <> 2
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='scheduled_candidate_logging_candidate_rules'
        AND column_name='is_enabled' AND column_default='false')
  THEN RAISE EXCEPTION 'Migration 197 verification failed'; END IF;
END $verify$;
COMMIT;
