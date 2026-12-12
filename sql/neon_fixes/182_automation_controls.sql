-- Automation Control Center: database dials for AI Apply automation and the
-- managed pilot candidate list. Idempotent and additive; every control seeds off.
BEGIN;

CREATE TABLE IF NOT EXISTS automation_controls (
  key text PRIMARY KEY CHECK (key IN (
    'ai_apply_pause_all','ai_apply_ticket_events','ai_apply_agent_dispatcher',
    'ae_live_handoff','ats_preparation','account_recovery','ai_apply_db_pilot_enrollment')),
  enabled boolean NOT NULL DEFAULT false,
  reason text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO automation_controls (key, enabled) VALUES
  ('ai_apply_pause_all', false),
  ('ai_apply_ticket_events', false),
  ('ai_apply_agent_dispatcher', false),
  ('ae_live_handoff', false),
  ('ats_preparation', false),
  ('account_recovery', false),
  ('ai_apply_db_pilot_enrollment', false)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_apply_pilot_candidates (
  candidate_id uuid PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true,
  note text,
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
