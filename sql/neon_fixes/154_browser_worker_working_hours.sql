-- An idle worker can advertise its next opening without reserving a ticket.
ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS schedule_time_zone text,
  ADD COLUMN IF NOT EXISTS next_claim_at timestamptz;
ALTER TABLE browser_worker_queue_jobs ADD COLUMN IF NOT EXISTS pickup_after timestamptz;

CREATE OR REPLACE FUNCTION set_browser_worker_pickup_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.queue_lane = 'ai_apply' THEN
    SELECT w.next_claim_at INTO NEW.pickup_after FROM browser_worker_queue_workers w
      WHERE w.id=NEW.worker_id AND w.next_claim_at>now()
        AND NEW.candidate_id=ANY(w.advertised_candidate_ids);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS browser_worker_set_pickup_time ON browser_worker_queue_jobs;
CREATE TRIGGER browser_worker_set_pickup_time BEFORE INSERT ON browser_worker_queue_jobs
  FOR EACH ROW EXECUTE FUNCTION set_browser_worker_pickup_time();

CREATE OR REPLACE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mutable_columns text[] := ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at',
  'result','result_hash','completed_at','started_at','pickup_after'];
BEGIN
  IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
    RAISE EXCEPTION 'Worker queue application snapshots are immutable';
  END IF;
  IF OLD.status NOT IN ('queued','leased') AND NEW IS DISTINCT FROM OLD THEN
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
     (OLD.status <> 'queued' OR NEW.status <> 'queued' OR OLD.queue_lane <> 'ai_apply') THEN
    RAISE EXCEPTION 'Only queued AI tickets may be rescheduled';
  END IF;
  RETURN NEW;
END;
$$;
