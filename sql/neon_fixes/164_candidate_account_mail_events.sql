-- Account recovery/verification mail metadata, separate from the operating inbox.
-- No body, snippet, subject, code, or reset URL is persisted here.
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_account_mail_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  integration_account_id uuid NOT NULL REFERENCES integration_accounts(id) ON DELETE CASCADE,
  gmail_message_id text NOT NULL,
  gmail_thread_id text NOT NULL,
  sender_email text,
  category text NOT NULL CHECK (category IN ('signup','verification','password_reset')),
  candidate_match_method text,
  sent_at timestamptz NOT NULL,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_account_id, gmail_message_id)
);
CREATE INDEX IF NOT EXISTS candidate_account_mail_events_candidate_time_idx
  ON candidate_account_mail_events (candidate_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS candidate_account_mail_events_time_idx
  ON candidate_account_mail_events (sent_at DESC);

CREATE TABLE IF NOT EXISTS candidate_account_mail_backfills (
  integration_account_id uuid PRIMARY KEY REFERENCES integration_accounts(id) ON DELETE CASCADE,
  next_page_token text,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE candidate_account_mail_events IS
  'Metadata for employer signup, verification, and reset mail; sensitive message content remains in the authorized mailbox.';

COMMIT;
