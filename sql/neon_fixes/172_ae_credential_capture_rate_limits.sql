CREATE TABLE IF NOT EXISTS candidate_employer_credential_capture_rate_limits (
  actor_user_id uuid PRIMARY KEY REFERENCES profiles(user_id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL,
  capture_count integer NOT NULL CHECK (capture_count BETWEEN 1 AND 10)
);

COMMENT ON TABLE candidate_employer_credential_capture_rate_limits IS
  'Atomic per-AE minute-window cap for Credential Assist writes; independent of pruned credential version history.';
