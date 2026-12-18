-- Allow a reviewed portal playbook to carry account_policy 'bot_account_v1'
-- (the lab PC bot may sign up and sign in). 'human_only' stays the default.
-- Additive and idempotent. It changes no existing row and enables nothing:
-- the server still only returns the policy for an approved playbook, and the
-- worker acts on it only behind its own flags.
BEGIN;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'portal_playbook_versions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%account_policy%'
  LOOP
    EXECUTE format('ALTER TABLE portal_playbook_versions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE portal_playbook_versions
  ADD CONSTRAINT portal_playbook_versions_account_policy_check
  CHECK (account_policy IN ('human_only','bot_account_v1'));

ALTER TABLE portal_playbook_versions
  ALTER COLUMN account_policy SET DEFAULT 'human_only';

COMMIT;
