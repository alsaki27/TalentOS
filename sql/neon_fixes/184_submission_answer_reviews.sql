-- Existing submission records remain pending until staff review them.
BEGIN;
ALTER TABLE candidate_submission_records
  ADD COLUMN IF NOT EXISTS approved_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS approved_by_name text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS application_fact_id uuid,
  ADD COLUMN IF NOT EXISTS application_fact_revision integer;

ALTER TABLE candidate_submission_records
  DROP CONSTRAINT IF EXISTS submission_review_complete,
  DROP CONSTRAINT IF EXISTS submission_review_fact;
ALTER TABLE candidate_submission_records
  ADD CONSTRAINT submission_review_complete CHECK (
    num_nonnulls(approved_by_user_id, approved_by_name, approved_at, application_fact_id, application_fact_revision) IN (0,5)
  ),
  ADD CONSTRAINT submission_review_fact FOREIGN KEY (application_fact_id, application_fact_revision)
    REFERENCES candidate_application_facts(id, revision);

CREATE INDEX IF NOT EXISTS submission_review_fact_idx
  ON candidate_submission_records(candidate_id, application_fact_id, application_fact_revision)
  WHERE approved_at IS NOT NULL;
COMMIT;
