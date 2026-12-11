-- Explicitly reusable, organization-wide answers for non-candidate-specific
-- application questions. Each write is revisioned and copied to an audit log.
BEGIN;

CREATE TABLE IF NOT EXISTS global_application_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 400),
  question_key text NOT NULL UNIQUE CHECK (char_length(question_key) BETWEEN 1 AND 400),
  value_kind text NOT NULL CHECK (value_kind IN ('text','boolean','integer','decimal','date','option')),
  answer_value jsonb NOT NULL,
  source_ref text NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 300),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','revoked')),
  created_by_user_id uuid NOT NULL REFERENCES profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id uuid NOT NULL REFERENCES profiles(user_id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (value_kind IN ('text','date','option') AND jsonb_typeof(answer_value) = 'string')
    OR (value_kind = 'boolean' AND jsonb_typeof(answer_value) = 'boolean')
    OR (value_kind IN ('integer','decimal') AND jsonb_typeof(answer_value) = 'number')
  )
);

CREATE TABLE IF NOT EXISTS global_application_answer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_id uuid NOT NULL REFERENCES global_application_answers(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  action text NOT NULL CHECK (action IN ('created','updated','revoked')),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 400),
  question_key text NOT NULL CHECK (char_length(question_key) BETWEEN 1 AND 400),
  value_kind text NOT NULL CHECK (value_kind IN ('text','boolean','integer','decimal','date','option')),
  answer_value jsonb NOT NULL,
  source_ref text NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 300),
  actor_user_id uuid NOT NULL REFERENCES profiles(user_id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (answer_id, revision)
);

CREATE INDEX IF NOT EXISTS global_application_answer_events_question_idx
  ON global_application_answer_events(question_key, occurred_at DESC);

COMMIT;
