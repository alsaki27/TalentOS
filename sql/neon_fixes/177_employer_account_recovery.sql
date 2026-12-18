-- Lease-bound employer account recovery and one-time email material.
-- Reset links and verification codes are encrypted and consumed once.
BEGIN;

ALTER TABLE candidate_employer_credential_versions
  DROP CONSTRAINT IF EXISTS candidate_employer_credential_versions_source_check;
ALTER TABLE candidate_employer_credential_versions
  ADD CONSTRAINT candidate_employer_credential_versions_source_check
  CHECK (source IN ('worker_signup','worker_reset','ae_signup','ae_reset','ae_login'));

ALTER TABLE candidate_employer_account_events
  DROP CONSTRAINT IF EXISTS candidate_employer_account_events_event_type_check;
ALTER TABLE candidate_employer_account_events
  ADD CONSTRAINT candidate_employer_account_events_event_type_check CHECK (event_type IN (
    'signup_page','signup_submitted','signup_confirmed','signin_page','signin_submitted',
    'reset_page','reset_submitted','verification_page','challenge_page'
  ));

CREATE TABLE IF NOT EXISTS employer_account_recovery_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/]+$' AND length(portal_origin)<=253),
  login_email text NOT NULL CHECK (length(login_email) BETWEEN 3 AND 320),
  kind text NOT NULL CHECK (kind IN ('password_reset','email_verification')),
  state text NOT NULL CHECK (state IN ('requested','email_matched','secret_ready','secret_consumed','completed','failed','expired')),
  failure_reason text,
  gmail_message_id text,
  source_observation_id uuid,
  credential_version_id uuid REFERENCES candidate_employer_credential_versions(id) ON DELETE SET NULL,
  lease_token_hash text NOT NULL CHECK (lease_token_hash ~ '^[a-f0-9]{64}$'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS employer_account_recovery_one_active
  ON employer_account_recovery_requests(candidate_id, portal_origin)
  WHERE state IN ('requested','email_matched','secret_ready','secret_consumed');
CREATE INDEX IF NOT EXISTS employer_account_recovery_rate_limit
  ON employer_account_recovery_requests(candidate_id, portal_origin, requested_at DESC);
CREATE INDEX IF NOT EXISTS employer_account_recovery_request_ticket
  ON employer_account_recovery_requests(request_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS employer_account_recovery_secrets (
  recovery_id uuid PRIMARY KEY REFERENCES employer_account_recovery_requests(id) ON DELETE CASCADE,
  payload_kind text NOT NULL CHECK (payload_kind IN ('reset_link','verification_code')),
  encrypted_payload text NOT NULL CHECK (encrypted_payload LIKE 'enc:%'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE IF NOT EXISTS employer_account_recovery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recovery_id uuid NOT NULL REFERENCES employer_account_recovery_requests(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('worker','system')),
  action text NOT NULL CHECK (action IN ('requested','email_matched','secret_ready','secret_consumed','completed','failed','expired')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employer_account_recovery_events_ticket
  ON employer_account_recovery_events(request_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS employer_account_orchestrator_states (
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/]+$' AND length(portal_origin)<=253),
  state text NOT NULL CHECK (state IN ('unknown','signup_pending','verification_pending','active','reset_pending','locked_out','blocked_human')),
  active_recovery_id uuid REFERENCES employer_account_recovery_requests(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, portal_origin)
);

COMMENT ON TABLE employer_account_recovery_requests IS
  'Lease-bound account recovery state; contains no password, email body, reset link, or one-time code.';
COMMENT ON TABLE employer_account_recovery_secrets IS
  'Single-use AES-GCM reset links or verification codes; encrypted payload is deleted atomically on redemption/expiry.';
COMMENT ON TABLE employer_account_orchestrator_states IS
  'Deterministic candidate/portal account state. Secret values and message contents never belong here.';

COMMIT;
