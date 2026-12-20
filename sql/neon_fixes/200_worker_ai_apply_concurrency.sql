BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS max_ai_apply_concurrent_jobs integer NOT NULL DEFAULT 1;

DO $$ BEGIN
  ALTER TABLE browser_worker_queue_workers ADD CONSTRAINT browser_worker_queue_worker_ai_capacity_ck
    CHECK (max_ai_apply_concurrent_jobs BETWEEN 1 AND 5);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DROP INDEX IF EXISTS browser_worker_queue_worker_lease;

-- AI Apply may lease multiple candidates, but a single candidate profile can
-- never be active twice on the same PC. Other lanes retain the original
-- one-active-job-per-worker contract.
CREATE UNIQUE INDEX IF NOT EXISTS browser_worker_queue_worker_ai_candidate_lease
  ON browser_worker_queue_jobs(worker_id, candidate_id)
  WHERE status = 'leased' AND queue_lane = 'ai_apply';
CREATE UNIQUE INDEX IF NOT EXISTS browser_worker_queue_worker_legacy_lease
  ON browser_worker_queue_jobs(worker_id)
  WHERE status = 'leased' AND queue_lane IS DISTINCT FROM 'ai_apply';
CREATE INDEX IF NOT EXISTS browser_worker_queue_worker_live_ai_leases
  ON browser_worker_queue_jobs(worker_id, lease_expires_at, candidate_id)
  WHERE status = 'leased' AND queue_lane = 'ai_apply';

COMMIT;
