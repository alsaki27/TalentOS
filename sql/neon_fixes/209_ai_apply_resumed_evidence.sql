-- Server-only evidence pin for opt-in resumptions. Existing queue rows stay unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE browser_worker_queue_jobs ADD COLUMN IF NOT EXISTS ai_answer_evidence text
  CHECK (ai_answer_evidence IS NULL OR
    (ai_answer_evidence ~ '^[a-f0-9]{32}$' AND queue_lane='ai_apply' AND portal_access_id IS NOT NULL));
COMMIT;
