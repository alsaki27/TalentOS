-- Worker-owned employer observations and independently signed partner receipts use
-- separate credential checks. Queue snapshots are immutable under migration 152.
ALTER TABLE browser_worker_queue_workers ADD COLUMN IF NOT EXISTS browser_submission_origins text[] NOT NULL DEFAULT '{}';
ALTER TABLE browser_worker_queue_jobs ADD COLUMN IF NOT EXISTS browser_policy jsonb;
ALTER TABLE browser_worker_submission_attempts
  ADD COLUMN IF NOT EXISTS evidence_type text NOT NULL DEFAULT 'signed_provider'
    CHECK (evidence_type IN ('signed_provider','worker_browser')),
  ALTER COLUMN receipt_public_key DROP NOT NULL;
ALTER TABLE browser_worker_submission_attempts DROP CONSTRAINT IF EXISTS browser_worker_submission_attempts_evidence_check;
ALTER TABLE browser_worker_submission_attempts ADD CONSTRAINT browser_worker_submission_attempts_evidence_check
  CHECK ((evidence_type='signed_provider' AND receipt_public_key IS NOT NULL) OR
         (evidence_type='worker_browser' AND receipt_public_key IS NULL));
ALTER TABLE browser_worker_submission_attempts DROP CONSTRAINT IF EXISTS browser_worker_submission_attempts_observed_reason_check;
ALTER TABLE browser_worker_submission_attempts ADD CONSTRAINT browser_worker_submission_attempts_observed_reason_check
  CHECK (observed_reason IN ('partner_timeout','partner_response_unavailable','partner_receipt_mismatch','partner_receipt_rejected',
    'receipt_acknowledgement_unavailable','browser_submit_unconfirmed','browser_confirmation_mismatch','browser_receipt_unavailable'));
