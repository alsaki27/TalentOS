-- Stable caller idempotency keys for answer requests, Gmail events and retries.
BEGIN;

ALTER TABLE ai_apply_ticket_events
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_ticket_events_idempotency_key_idx
  ON ai_apply_ticket_events (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMIT;
