-- AE-captured employer credentials share the encrypted vault without
-- overwriting a previously confirmed worker credential.
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_employer_credential_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/]+$' AND length(portal_origin)<=253),
  login_email text NOT NULL CHECK (length(login_email) BETWEEN 3 AND 320),
  encrypted_password text NOT NULL CHECK (encrypted_password LIKE 'enc:%'),
  source text NOT NULL CHECK (source IN ('worker_signup','ae_signup','ae_reset','ae_login')),
  state text NOT NULL CHECK (state IN ('pending','confirmed','invalid','superseded')),
  created_by_user_id uuid REFERENCES profiles(user_id),
  created_by_worker_id uuid REFERENCES browser_worker_queue_workers(id),
  worker_request_id uuid REFERENCES browser_worker_queue_jobs(id),
  idempotency_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  invalidated_at timestamptz,
  CHECK ((created_by_user_id IS NOT NULL)::int + (created_by_worker_id IS NOT NULL)::int = 1),
  CHECK ((created_by_worker_id IS NULL) = (worker_request_id IS NULL)),
  CHECK ((state='confirmed') = (confirmed_at IS NOT NULL)),
  CHECK ((state='invalid') = (invalidated_at IS NOT NULL)),
  UNIQUE (candidate_id,portal_origin,idempotency_key)
);
CREATE INDEX IF NOT EXISTS candidate_employer_credential_versions_lookup_idx
  ON candidate_employer_credential_versions(candidate_id,portal_origin,state,created_at DESC);
CREATE INDEX IF NOT EXISTS candidate_employer_credential_versions_ticket_idx
  ON candidate_employer_credential_versions(application_id,created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_employer_credential_version_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES candidate_employer_credential_versions(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES profiles(user_id),
  actor_worker_id uuid REFERENCES browser_worker_queue_workers(id),
  worker_request_id uuid REFERENCES browser_worker_queue_jobs(id),
  action text NOT NULL CHECK (action IN
    ('credential_captured','credential_promoted','credential_invalidated','credential_autofilled')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((actor_user_id IS NOT NULL)::int + (actor_worker_id IS NOT NULL)::int = 1),
  CHECK ((actor_worker_id IS NULL) = (worker_request_id IS NULL))
);
CREATE INDEX IF NOT EXISTS candidate_employer_credential_version_events_lookup_idx
  ON candidate_employer_credential_version_events(candidate_id,occurred_at DESC);

COMMENT ON TABLE candidate_employer_credential_versions IS
  'Versioned AES-GCM employer credentials. AE pending versions never overwrite legacy/current confirmed worker credentials.';
COMMENT ON TABLE candidate_employer_credential_version_events IS
  'Secret-free actor and ticket audit for versioned credentials. Never store password, OTP, reset link, or message content.';
COMMIT;
