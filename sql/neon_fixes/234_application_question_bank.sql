-- Questions that application forms ask, so staff can answer them ahead of time.
-- Questions only: answers stay in candidate_application_facts. Additive and safe to rerun.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS application_question_bank (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_key text NOT NULL UNIQUE,
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 400),
  choices jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(choices) = 'array'),
  sort text NOT NULL,
  forms_asking integer NOT NULL DEFAULT 0 CHECK (forms_asking >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS application_question_bank_asked_idx
  ON application_question_bank (forms_asking DESC, question_key);
ALTER TABLE application_question_bank ENABLE ROW LEVEL SECURITY;
COMMIT;
