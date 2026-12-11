-- Employer-portal account observations. Passwords and reset tokens never belong here.
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_employer_account_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL,
  recorded_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  extension_key_id uuid REFERENCES extension_api_keys(id) ON DELETE SET NULL,
  portal_key text NOT NULL CHECK (length(portal_key) BETWEEN 1 AND 512),
  portal_origin text NOT NULL CHECK (length(portal_origin) BETWEEN 1 AND 255),
  page_url text NOT NULL CHECK (length(page_url) BETWEEN 1 AND 2048),
  login_email text NOT NULL DEFAULT '' CHECK (length(login_email) <= 320),
  event_type text NOT NULL CHECK (event_type IN (
    'signup_page','signup_submitted','signin_page','signin_submitted',
    'reset_page','reset_submitted','verification_page','challenge_page'
  )),
  password_field_seen boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (instance_id, event_id)
);
CREATE INDEX IF NOT EXISTS candidate_employer_account_events_candidate_time_idx
  ON candidate_employer_account_events (candidate_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS candidate_employer_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal_key text NOT NULL CHECK (length(portal_key) BETWEEN 1 AND 512),
  portal_origin text NOT NULL CHECK (length(portal_origin) BETWEEN 1 AND 255),
  login_email text NOT NULL DEFAULT '' CHECK (length(login_email) <= 320),
  state text NOT NULL CHECK (state IN (
    'signup_page','signup_submitted','signin_page','signin_submitted',
    'reset_page','reset_submitted','verification_page','challenge_page'
  )),
  credential_location text NOT NULL DEFAULT 'unknown'
    CHECK (credential_location IN ('unknown','browser_profile')),
  password_field_seen boolean NOT NULL DEFAULT false,
  last_event_id uuid NOT NULL,
  last_event_at timestamptz NOT NULL,
  last_page_url text NOT NULL,
  created_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, portal_key)
);
CREATE INDEX IF NOT EXISTS candidate_employer_accounts_candidate_idx
  ON candidate_employer_accounts (candidate_id, updated_at DESC);

COMMENT ON TABLE candidate_employer_accounts IS
  'Observed employer-portal account state, not proof of successful account creation or sign-in. Credential location is unknown unless separately confirmed.';
COMMENT ON TABLE candidate_employer_account_events IS
  'Immutable extension observations with no passwords, reset tokens, or verification codes.';

COMMIT;
