-- Link agent proposals to the exact worker result and inbound message they came from.
ALTER TABLE ai_apply_agent_suggestions
  ADD COLUMN IF NOT EXISTS source_request_id uuid,
  ADD COLUMN IF NOT EXISTS source_email_communication_id uuid,
  ADD COLUMN IF NOT EXISTS source_question_index smallint;

ALTER TABLE ai_apply_agent_suggestions
  DROP CONSTRAINT IF EXISTS ai_apply_agent_suggestions_status_check;
ALTER TABLE ai_apply_agent_suggestions
  ADD CONSTRAINT ai_apply_agent_suggestions_status_check
  CHECK (status IN ('proposed','sending','accepting','accepted','edited','rejected','expired','auto_applied'));

CREATE INDEX IF NOT EXISTS ai_apply_agent_suggestions_source_request_idx
  ON ai_apply_agent_suggestions (source_request_id, source_question_index)
  WHERE source_request_id IS NOT NULL;

-- The unique request/index key reserves delivery before invoking the external
-- email provider. An interrupted or failed send is visible and cannot be retried
-- automatically, preventing a duplicate candidate email after an ambiguous result.
CREATE TABLE IF NOT EXISTS ai_apply_candidate_question_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_id uuid NOT NULL REFERENCES ai_apply_agent_suggestions(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  question_index smallint NOT NULL CHECK (question_index BETWEEN 0 AND 49),
  state text NOT NULL CHECK (state IN ('sending','sent','failed')),
  email_log_id uuid,
  body_sha256 char(64) NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  sent_by uuid NOT NULL,
  failure_code text CHECK (failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_:-]{0,99}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (suggestion_id),
  UNIQUE (request_id, question_index)
);

-- Bind the exact inbound message selected by an AE, as well as its Gmail thread.
-- The message id is deliberately not a foreign key so this migration can be
-- rehearsed in the isolated AI Apply schema without importing Gmail tables.
ALTER TABLE ai_apply_candidate_question_threads
  ADD COLUMN IF NOT EXISTS email_communication_id uuid;

DO $drop_old_thread_key$
DECLARE old_key record;
BEGIN
  FOR old_key IN
    SELECT conname FROM pg_constraint
     WHERE conrelid='ai_apply_candidate_question_threads'::regclass AND contype='u'
       AND pg_get_constraintdef(oid) LIKE '%gmail_thread_id%'
       AND pg_get_constraintdef(oid) LIKE '%question_index%'
  LOOP
    EXECUTE format('ALTER TABLE ai_apply_candidate_question_threads DROP CONSTRAINT %I',old_key.conname);
  END LOOP;
END
$drop_old_thread_key$;

CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_question_reply_message_once_idx
  ON ai_apply_candidate_question_threads (candidate_id, application_id, request_id,
    email_communication_id, question_index)
  WHERE email_communication_id IS NOT NULL;

DO $active_question_binding_preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM ai_apply_candidate_question_threads
     WHERE active=true
     GROUP BY application_id,candidate_id,request_id,question_index
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Migration 183 found multiple active inbound-message bindings for one application question; reconcile those rows before retrying.';
  END IF;
END
$active_question_binding_preflight$;

-- One active reply per ticket question. The exact-message unique key above also
-- prevents one inbound email from being rebound to the same question.
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_question_active_binding_once_idx
  ON ai_apply_candidate_question_threads (application_id,candidate_id,request_id,question_index)
  WHERE active=true;

CREATE INDEX IF NOT EXISTS ai_apply_question_sends_pending_idx
  ON ai_apply_candidate_question_sends (application_id, created_at DESC)
  WHERE state = 'sent';
