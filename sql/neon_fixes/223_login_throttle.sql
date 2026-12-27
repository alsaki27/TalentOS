-- Counts password sign-in attempts so repeated guessing can be slowed down.
-- Keys are SHA-256 digests; no email address or IP address is stored.
CREATE TABLE IF NOT EXISTS login_throttle (
  key text PRIMARY KEY,
  attempts integer NOT NULL,
  window_started_at timestamptz NOT NULL DEFAULT now()
);
