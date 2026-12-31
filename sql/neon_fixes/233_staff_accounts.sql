-- Staff invites, password reset, profile photo and sign-in codes.
-- Additive only and safe to rerun. Nothing reads these until
-- STAFF_ACCOUNTS_ENABLED is on. Apply before turning that switch on.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS avatar_key text,
  ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS code_exempt boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS totp_secret_encrypted text,
  ADD COLUMN IF NOT EXISTS totp_enabled_at timestamptz,
  -- The 30-second step of the last authenticator code accepted, so a code works once.
  ADD COLUMN IF NOT EXISTS totp_last_step bigint;

CREATE TABLE IF NOT EXISTS staff_account_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN
    ('invite','reset','confirm_email','email_change','sign_in','admin_code','trusted_device')),
  user_id uuid REFERENCES profiles(user_id) ON DELETE CASCADE,
  email text NOT NULL,
  -- SHA-256 of the link or cookie value. The value itself is never stored.
  token_hash text NOT NULL,
  code_hash text,
  attempts integer NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staff_account_tokens_hash_idx
  ON staff_account_tokens (purpose, token_hash);
CREATE INDEX IF NOT EXISTS staff_account_tokens_user_idx
  ON staff_account_tokens (user_id, purpose, created_at DESC);
