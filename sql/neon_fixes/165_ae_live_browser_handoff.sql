-- Attended handoff stays attached to a live leased browser-worker attempt.
BEGIN;

CREATE TABLE IF NOT EXISTS browser_handoff_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id),
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 2),
  gate_key uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('gate','review')),
  reason text NOT NULL CHECK (reason ~ '^[a-z0-9_]{1,100}$'),
  origin text NOT NULL,
  profile_version text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','claimed','focus_requested','focused','resume_requested','submit_requested','resolved','unresolved','expired')),
  ae_user_id uuid REFERENCES profiles(user_id),
  ae_lease_expires_at timestamptz,
  deadline_at timestamptz NOT NULL DEFAULT (now() + interval '20 minutes'),
  focus_requested_at timestamptz,
  focused_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  verification_note text,
  UNIQUE(request_id, attempt, gate_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS browser_handoff_one_active_per_request
  ON browser_handoff_tickets(request_id) WHERE status IN
    ('queued','claimed','focus_requested','focused','resume_requested','submit_requested');
CREATE UNIQUE INDEX IF NOT EXISTS browser_handoff_one_interactive_per_worker
  ON browser_handoff_tickets(worker_id) WHERE status IN
    ('claimed','focus_requested','focused','resume_requested','submit_requested');
CREATE INDEX IF NOT EXISTS browser_handoff_queue_order
  ON browser_handoff_tickets(status, created_at, id);
CREATE INDEX IF NOT EXISTS browser_handoff_active_deadline
  ON browser_handoff_tickets(deadline_at) WHERE status IN
    ('queued','claimed','focus_requested','focused','resume_requested','submit_requested');
CREATE INDEX IF NOT EXISTS browser_handoff_ae_active
  ON browser_handoff_tickets(ae_user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS browser_handoff_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES browser_handoff_tickets(id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('worker','ae','system')),
  actor_id uuid,
  action text NOT NULL,
  from_status text,
  to_status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS browser_handoff_events_ticket_time
  ON browser_handoff_events(ticket_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS browser_handoff_once_detected
  ON browser_handoff_events(ticket_id) WHERE action='detected';

COMMIT;
