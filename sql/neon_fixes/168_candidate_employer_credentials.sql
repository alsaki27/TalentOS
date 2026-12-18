-- Worker-only employer credential vault. Passwords are AES-GCM ciphertext;
-- pending credentials do not imply that an employer account exists.
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_employer_credentials (
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/]+$' AND length(portal_origin) <= 253),
  login_email text NOT NULL CHECK (length(login_email) BETWEEN 3 AND 320),
  encrypted_password text NOT NULL CHECK (encrypted_password LIKE 'enc:%'),
  state text NOT NULL CHECK (state IN ('pending','confirmed')),
  confirmed_at timestamptz,
  created_by_worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, portal_origin),
  CHECK ((state='pending' AND confirmed_at IS NULL) OR (state='confirmed' AND confirmed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS candidate_employer_credential_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (length(portal_origin) BETWEEN 9 AND 253),
  worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id),
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('credential_pending','signup_confirmed','credential_retrieved')),
  login_email text NOT NULL CHECK (length(login_email) BETWEEN 3 AND 320),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS candidate_employer_credential_events_lookup_idx
  ON candidate_employer_credential_events(candidate_id,portal_origin,occurred_at DESC);

ALTER TABLE candidate_employer_account_events DROP CONSTRAINT IF EXISTS candidate_employer_account_events_event_type_check;
ALTER TABLE candidate_employer_account_events ADD CONSTRAINT candidate_employer_account_events_event_type_check CHECK (event_type IN (
  'signup_page','signup_submitted','signup_confirmed','signin_page','signin_submitted',
  'reset_page','reset_submitted','verification_page','challenge_page'
));
ALTER TABLE candidate_employer_accounts DROP CONSTRAINT IF EXISTS candidate_employer_accounts_state_check;
ALTER TABLE candidate_employer_accounts ADD CONSTRAINT candidate_employer_accounts_state_check CHECK (state IN (
  'signup_page','signup_submitted','signup_confirmed','signin_page','signin_submitted',
  'reset_page','reset_submitted','verification_page','challenge_page'
));

COMMENT ON TABLE candidate_employer_credentials IS
  'Candidate/site-scoped AES-GCM encrypted employer login secrets. Decryption is available only through an active browser worker lease.';
COMMENT ON TABLE candidate_employer_credential_events IS
  'Audit trail for worker credential save, explicit signup confirmation, and retrieval; never contains secret values.';

COMMIT;
