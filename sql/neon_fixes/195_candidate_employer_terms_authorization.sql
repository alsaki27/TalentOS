-- Candidate-authorized employer portal terms acceptance.
-- A manager records, once per candidate, that the candidate agreed that the
-- lab PC bot may tick an employer portal's terms checkbox on their behalf.
-- Nothing here enables the behaviour: the server also needs
-- AI_APPLY_BOT_TERMS_ACCEPTANCE_ENABLED=true (default off).
-- Additive and idempotent. Staff columns reference profiles(user_id).
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_employer_terms_authorizations (
  candidate_id uuid PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,
  authorized boolean NOT NULL,
  authorization_version text NOT NULL CHECK (length(authorization_version) BETWEEN 1 AND 64),
  authorized_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  authorized_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  note text CHECK (note IS NULL OR length(note) <= 500),
  CHECK (revoked_at IS NULL OR authorized = false)
);

CREATE TABLE IF NOT EXISTS candidate_employer_terms_authorization_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('authorized','revoked')),
  actor uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  version text NOT NULL CHECK (length(version) BETWEEN 1 AND 64)
);

CREATE INDEX IF NOT EXISTS candidate_employer_terms_events_candidate_idx
  ON candidate_employer_terms_authorization_events (candidate_id, at DESC);

COMMIT;
