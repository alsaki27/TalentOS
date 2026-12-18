-- Allow a one-time email verification LINK as a recovery secret (in addition to reset links and codes).
-- Idempotent: the CHECK is dropped by its auto-generated name and re-added with the wider list.
-- Existing rows keep their payload_kind; no data is rewritten.
BEGIN;

ALTER TABLE employer_account_recovery_secrets
  DROP CONSTRAINT IF EXISTS employer_account_recovery_secrets_payload_kind_check;
ALTER TABLE employer_account_recovery_secrets
  ADD CONSTRAINT employer_account_recovery_secrets_payload_kind_check
  CHECK (payload_kind IN ('reset_link','verification_code','verification_link'));

COMMENT ON TABLE employer_account_recovery_secrets IS
  'Single-use AES-GCM reset links, verification links or verification codes; encrypted payload is deleted atomically on redemption/expiry.';

COMMIT;
