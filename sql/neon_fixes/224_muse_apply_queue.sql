-- Muse Apply Queue and Grunter Apply Queue. Safe to rerun.
ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_ae_stage_check;
ALTER TABLE applications ADD CONSTRAINT applications_ae_stage_check CHECK (
  ae_stage IN ('in_ai_pipeline', 'ready_for_review', 'ready_for_application', 'ready_for_muse', 'grunter_apply', 'applied'));

-- Some databases also constrain application_stage (neon/migrations/20260813); widen it only where it exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'applications_application_stage_check') THEN
    ALTER TABLE applications DROP CONSTRAINT applications_application_stage_check;
    ALTER TABLE applications ADD CONSTRAINT applications_application_stage_check CHECK (application_stage IN (
      'in_ai_pipeline', 'ready_for_review', 'ready_for_application', 'ready_for_muse', 'grunter_apply',
      'applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn', 'on_hold', 'closed'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS muse_candidate_assignments (
  candidate_id uuid PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,
  muse_number smallint NOT NULL CHECK (muse_number BETWEEN 1 AND 3),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS muse_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  question text NOT NULL,
  asked_by uuid,
  asked_at timestamptz NOT NULL DEFAULT now(),
  answer text,
  answered_by uuid,
  answered_by_name text,
  answered_at timestamptz
);
CREATE INDEX IF NOT EXISTS muse_questions_application_idx ON muse_questions (application_id);
