BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS lab_controls jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS lab_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lab_color_sync_at timestamptz;
CREATE TABLE IF NOT EXISTS lab_worker_control_events (
  worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id),
  revision integer NOT NULL,
  actor_id uuid NOT NULL,
  change jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(worker_id,revision)
);
COMMIT;
