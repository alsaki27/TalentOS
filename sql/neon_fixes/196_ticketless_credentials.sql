-- Ticketless AE employer credentials: an account belongs to the candidate and the site, not to a ticket.
-- candidate_employer_credential_versions.application_id may be NULL for ae_signup and ae_login only.
-- ae_reset and every worker_* source stay ticket-bound (they are created under a worker lease or a recovery request).
-- Idempotent: DROP NOT NULL is a no-op when already dropped; the CHECKs are dropped and re-added by name.
BEGIN;

ALTER TABLE candidate_employer_credential_versions
  ALTER COLUMN application_id DROP NOT NULL;
ALTER TABLE candidate_employer_credential_versions
  DROP CONSTRAINT IF EXISTS candidate_employer_credential_versions_application_required;
ALTER TABLE candidate_employer_credential_versions
  ADD CONSTRAINT candidate_employer_credential_versions_application_required
  CHECK (application_id IS NOT NULL OR source IN ('ae_signup','ae_login'));

-- Audit rows for a ticketless AE capture have no ticket; they must still name the AE actor.
ALTER TABLE candidate_employer_credential_version_events
  ALTER COLUMN application_id DROP NOT NULL;
ALTER TABLE candidate_employer_credential_version_events
  DROP CONSTRAINT IF EXISTS candidate_employer_version_events_application_required;
ALTER TABLE candidate_employer_credential_version_events
  ADD CONSTRAINT candidate_employer_version_events_application_required
  CHECK (application_id IS NOT NULL OR actor_user_id IS NOT NULL);

COMMENT ON COLUMN candidate_employer_credential_versions.application_id IS
  'Ticket the credential was captured under. NULL only for ae_signup/ae_login captured without a ticket (candidate + site scoped).';

COMMIT;
