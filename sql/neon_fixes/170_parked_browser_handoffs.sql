-- A human-required CAPTCHA can retain its browser tab without occupying a PC lease.
-- Only an explicit AE resume may return the same pinned request to the claim queue.
BEGIN;

ALTER TABLE browser_worker_queue_jobs
  ADD COLUMN IF NOT EXISTS parked_resume_pending boolean NOT NULL DEFAULT false;
ALTER TABLE browser_handoff_tickets
  ADD COLUMN IF NOT EXISTS park_lease_token_hash text CHECK (park_lease_token_hash ~ '^[a-f0-9]{64}$');

DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'browser_worker_queue_jobs'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE browser_worker_queue_jobs DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE browser_worker_queue_jobs
  ADD CONSTRAINT browser_worker_queue_park_status_check CHECK
    (status IN ('queued','leased','parked','prepared','needs_human','failed','submission_unknown')),
  ADD CONSTRAINT browser_worker_queue_park_lease_check CHECK
    (status <> 'leased' OR (attempt > 0 AND profile_version IS NOT NULL AND lease_token_hash IS NOT NULL AND lease_expires_at IS NOT NULL)),
  ADD CONSTRAINT browser_worker_queue_park_result_check CHECK
    ((status IN ('queued','leased','parked') AND completed_at IS NULL AND result IS NULL AND result_hash IS NULL)
      OR (status NOT IN ('queued','leased','parked') AND completed_at IS NOT NULL AND result IS NOT NULL AND result_hash IS NOT NULL)),
  ADD CONSTRAINT browser_worker_queue_park_pending_check CHECK
    (NOT parked_resume_pending OR (status='queued' AND attempt>0));

DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'browser_handoff_tickets'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE browser_handoff_tickets DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE browser_handoff_tickets
  ADD CONSTRAINT browser_handoff_park_status_check CHECK (status IN
    ('queued','claimed','focus_requested','focused','resume_requested','parked','resumed','resolved','unresolved','expired'));

DROP INDEX IF EXISTS browser_worker_queue_active_application;
CREATE UNIQUE INDEX browser_worker_queue_active_application
  ON browser_worker_queue_jobs(application_id) WHERE status IN ('queued','leased','parked','submission_unknown');

CREATE OR REPLACE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mutable_columns text[] := ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at',
  'result','result_hash','completed_at','started_at','pickup_after','parked_resume_pending'];
BEGIN
  IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
    RAISE EXCEPTION 'Worker queue application snapshots are immutable';
  END IF;
  IF OLD.status NOT IN ('queued','leased','parked') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Worker queue terminal results are immutable';
  END IF;
  IF OLD.profile_version IS NOT NULL AND NEW.profile_version IS DISTINCT FROM OLD.profile_version THEN
    RAISE EXCEPTION 'Worker queue candidate profile is pinned across attempts';
  END IF;
  IF NEW.started_at IS DISTINCT FROM OLD.started_at AND
     (OLD.started_at IS NOT NULL OR NEW.status <> 'leased' OR OLD.status NOT IN ('queued','leased')) THEN
    RAISE EXCEPTION 'First worker pickup time is immutable';
  END IF;
  IF NEW.pickup_after IS DISTINCT FROM OLD.pickup_after AND
     NOT (OLD.queue_lane='ai_apply' AND
       ((OLD.status='queued' AND NEW.status='queued') OR
        (OLD.status='parked' AND NEW.status='queued'))) THEN
    RAISE EXCEPTION 'Only queued AI tickets or resumed parked tickets may be rescheduled';
  END IF;
  IF OLD.status='parked' AND NEW.status NOT IN ('parked','queued','needs_human') THEN
    RAISE EXCEPTION 'A parked ticket requires explicit resume';
  END IF;
  IF OLD.status='parked' AND NEW.status='needs_human' AND
     (NEW.result->>'reason' IS DISTINCT FROM 'parked_gate_expired' OR NEW.completed_at IS NULL) THEN
    RAISE EXCEPTION 'Only an expired parked gate may close without resume';
  END IF;
  IF OLD.status='parked' AND NEW.status='queued' AND
     (NOT NEW.parked_resume_pending OR NEW.lease_token_hash IS NOT NULL OR NEW.lease_expires_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Parked resume must invalidate the old lease';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
