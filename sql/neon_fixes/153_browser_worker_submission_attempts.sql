-- A reservation is saved before the final provider call. Even if the PC loses
-- its response, a second request for this application cannot submit it again.
CREATE TABLE IF NOT EXISTS browser_worker_submission_attempts (
  request_id uuid PRIMARY KEY REFERENCES browser_worker_queue_jobs(id) ON DELETE RESTRICT,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL UNIQUE REFERENCES applications(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  receipt_public_key text NOT NULL,
  facts_digest text NOT NULL CHECK (facts_digest ~ '^[a-f0-9]{64}$'),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'submission_unknown' CHECK (status IN ('submission_unknown','receipt_sync_pending','submitted')),
  confirmed_at timestamptz,
  observed_at timestamptz,
  observed_reason text CHECK (observed_reason IN ('partner_timeout','partner_response_unavailable','partner_receipt_mismatch','partner_receipt_rejected','receipt_acknowledgement_unavailable')),
  external_reference text,
  receipt jsonb,
  CHECK (expires_at > started_at),
  CHECK ((observed_at IS NULL) = (observed_reason IS NULL)),
  CHECK ((status = 'submission_unknown' AND confirmed_at IS NULL AND external_reference IS NULL AND receipt IS NULL)
    OR (status IN ('receipt_sync_pending','submitted') AND confirmed_at IS NOT NULL AND external_reference IS NOT NULL AND receipt IS NOT NULL)),
  UNIQUE (provider, external_reference)
);
