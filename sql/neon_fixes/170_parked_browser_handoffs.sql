-- A human-required CAPTCHA can retain its browser tab without occupying a PC lease.
-- Only an explicit AE resume may return the same pinned request to the claim queue.
BEGIN;

ALTER TABLE browser_worker_queue_jobs
  ADD COLUMN IF NOT EXISTS parked_resume_pending boolean NOT NULL DEFAULT false;
ALTER TABLE browser_handoff_tickets
  ADD COLUMN IF NOT EXISTS park_lease_token_hash text CHECK (park_lease_token_hash ~ '^[a-f0-9]{64}$');

ALTER TABLE browser_worker_queue_jobs
  DROP CONSTRAINT IF EXISTS browser_worker_queue_jobs_status_check;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='browser_worker_queue_jobs'::regclass
      AND conname='browser_worker_queue_park_status_check') THEN
    ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_status_check CHECK
      (status IN ('queued','leased','parked','prepared','needs_human','failed','submission_unknown'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='browser_worker_queue_jobs'::regclass
      AND conname='browser_worker_queue_park_lease_check') THEN
    ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_lease_check CHECK
      (status <> 'leased' OR (attempt > 0 AND profile_version IS NOT NULL AND lease_token_hash IS NOT NULL AND lease_expires_at IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='browser_worker_queue_jobs'::regclass
      AND conname='browser_worker_queue_park_result_check') THEN
    ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_result_check CHECK
      ((status IN ('queued','leased','parked') AND completed_at IS NULL AND result IS NULL AND result_hash IS NULL)
        OR (status NOT IN ('queued','leased','parked') AND completed_at IS NOT NULL AND result IS NOT NULL AND result_hash IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='browser_worker_queue_jobs'::regclass
      AND conname='browser_worker_queue_park_pending_check') THEN
    ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_park_pending_check CHECK
      (NOT parked_resume_pending OR (status='queued' AND attempt>0));
  END IF;
END;
$$;

ALTER TABLE browser_handoff_tickets
  DROP CONSTRAINT IF EXISTS browser_handoff_tickets_status_check;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='browser_handoff_tickets'::regclass
      AND conname='browser_handoff_park_status_check') THEN
    ALTER TABLE browser_handoff_tickets ADD CONSTRAINT browser_handoff_park_status_check CHECK (status IN
      ('queued','claimed','focus_requested','focused','resume_requested','parked','resumed','resolved','unresolved','expired'));
  END IF;
END;
$$;

-- Replace the pre-park index with a new name so later applications can leave
-- this covering uniqueness index in place instead of dropping/rebuilding it.
DROP INDEX IF EXISTS browser_worker_queue_active_application;
CREATE UNIQUE INDEX IF NOT EXISTS browser_worker_queue_active_application_with_parked
  ON browser_worker_queue_jobs(application_id) WHERE status IN ('queued','leased','parked','submission_unknown');

DO $$
DECLARE
  expected_source text := $function$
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
     (NEW.result->>'reason' NOT IN ('parked_gate_expired','parked_gate_exhausted','parked_cancelled','parked_unresolved')
       OR NEW.completed_at IS NULL) THEN
    RAISE EXCEPTION 'A parked gate needs an explicit terminal reason';
  END IF;
  IF OLD.status='parked' AND NEW.status='queued' AND
     (NOT NEW.parked_resume_pending OR NEW.lease_token_hash IS NOT NULL OR NEW.lease_expires_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Parked resume must invalidate the old lease';
  END IF;
  RETURN NEW;
END;
$function$;
  existing_source text;
BEGIN
  SELECT p.prosrc INTO existing_source
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid=p.pronamespace
  WHERE n.nspname=current_schema() AND p.proname='protect_browser_worker_queue_job' AND p.pronargs=0;

  IF existing_source IS DISTINCT FROM expected_source THEN
    EXECUTE format('CREATE OR REPLACE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS %L',
      expected_source);
  END IF;
END;
$$;

COMMIT;
