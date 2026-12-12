-- Durable ticket timeline and transactional outbox for AI Apply agents.
-- Event payloads are redacted and bounded by emitTicketEvent before insert.

CREATE TABLE IF NOT EXISTS ai_apply_ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  request_id text,
  stage text NOT NULL CHECK (length(stage) BETWEEN 1 AND 80),
  event_type text NOT NULL CHECK (length(event_type) BETWEEN 1 AND 100),
  actor_type text NOT NULL CHECK (actor_type IN ('system','worker','agent','ae','owner','candidate')),
  actor_id uuid,
  automation_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_apply_ticket_events_application_time_idx
  ON ai_apply_ticket_events (application_id, created_at, id);
CREATE INDEX IF NOT EXISTS ai_apply_ticket_events_candidate_time_idx
  ON ai_apply_ticket_events (candidate_id, created_at DESC)
  WHERE candidate_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_apply_ticket_events_type_time_idx
  ON ai_apply_ticket_events (event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_apply_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES ai_apply_ticket_events(id) ON DELETE CASCADE,
  automation_id text NOT NULL REFERENCES ai_automations(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','skipped','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text CHECK (last_error_code IS NULL OR length(last_error_code) <= 100),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, automation_id)
);

CREATE INDEX IF NOT EXISTS ai_apply_outbox_due_idx
  ON ai_apply_outbox (next_attempt_at, created_at, id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ai_apply_outbox_expired_lease_idx
  ON ai_apply_outbox (locked_until, id)
  WHERE status = 'running';
CREATE INDEX IF NOT EXISTS ai_apply_outbox_agent_status_idx
  ON ai_apply_outbox (automation_id, status, created_at DESC);

CREATE OR REPLACE FUNCTION ai_apply_ticket_events_reject_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ai_apply_ticket_events is append-only';
END;
$$;

DROP TRIGGER IF EXISTS ai_apply_ticket_events_append_only ON ai_apply_ticket_events;
CREATE TRIGGER ai_apply_ticket_events_append_only
  BEFORE UPDATE OR DELETE ON ai_apply_ticket_events
  FOR EACH ROW EXECUTE FUNCTION ai_apply_ticket_events_reject_mutation();
