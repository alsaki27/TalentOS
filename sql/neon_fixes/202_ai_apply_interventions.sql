-- Optional staff timing. No event values, question text, URLs, tokens or screenshots.
CREATE TABLE IF NOT EXISTS ai_apply_interventions (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('admin','manager','application_engineer')),
  checkpoint text NOT NULL CHECK (checkpoint IN ('routing','preparation','review','proof')),
  reason_family text NOT NULL CHECK (reason_family IN ('routing','answers','account','resume','technical','review','proof')),
  portal text NOT NULL CHECK (portal ~ '^[a-z][a-z0-9_]{0,39}$'),
  outcome text NOT NULL CHECK (outcome ~ '^[a-z_]{1,40}$'),
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at BETWEEN started_at AND started_at + interval '45 seconds')
);
CREATE INDEX IF NOT EXISTS ai_apply_interventions_ticket_time
  ON ai_apply_interventions(application_id,actor_id,started_at);
CREATE INDEX IF NOT EXISTS ai_apply_interventions_window
  ON ai_apply_interventions(started_at,portal,reason_family);
