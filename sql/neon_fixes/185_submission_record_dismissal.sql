-- Rejecting a recorded entry now hides it instead of deleting it. Raw events are kept,
-- so duplicates and unused entries can always be shown again. Purely additive.
BEGIN;
ALTER TABLE candidate_submission_records
  ADD COLUMN IF NOT EXISTS dismissed_at timestamptz,
  ADD COLUMN IF NOT EXISTS dismissed_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL;

-- A record is either verified or removed, never both.
ALTER TABLE candidate_submission_records
  DROP CONSTRAINT IF EXISTS submission_dismiss_not_approved;
ALTER TABLE candidate_submission_records
  ADD CONSTRAINT submission_dismiss_not_approved CHECK (dismissed_at IS NULL OR approved_at IS NULL);
COMMIT;
