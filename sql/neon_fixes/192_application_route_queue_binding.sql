BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS application_route_support boolean NOT NULL DEFAULT false;

ALTER TABLE browser_worker_queue_jobs
  ADD COLUMN IF NOT EXISTS application_route_id uuid,
  ADD COLUMN IF NOT EXISTS application_route_version bigint,
  ADD COLUMN IF NOT EXISTS application_route_destination_url text,
  ADD COLUMN IF NOT EXISTS application_route_posting_key text;

DO $$ BEGIN
  ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_application_route_tuple_ck
    CHECK ((application_route_id IS NULL AND application_route_version IS NULL AND
        application_route_destination_url IS NULL AND application_route_posting_key IS NULL) OR
      (application_route_id IS NOT NULL AND application_route_version IS NOT NULL AND application_route_version >= 0 AND
        application_route_destination_url IS NOT NULL AND application_route_destination_url=job_url AND
        application_route_destination_url ~ '^https://[^/?#]+/[^[:space:]]*' AND application_route_posting_key IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Route bindings are write-once at queue insertion and remain part of the
-- immutable job snapshot across claim, retry, park, and result transitions.
COMMENT ON COLUMN browser_worker_queue_jobs.application_route_id IS 'Immutable exact posting route selected for this attempt; no FK because route versions can be revoked.';
COMMENT ON COLUMN browser_worker_queue_jobs.application_route_version IS 'Monotonic route version bound when this AI Apply attempt was enqueued.';
COMMENT ON COLUMN browser_worker_queue_jobs.application_route_destination_url IS 'Exact verified destination URL bound for this attempt; never silently refreshed.';
COMMENT ON COLUMN browser_worker_queue_jobs.application_route_posting_key IS 'Exact canonical original posting identity used to bind this route.';

COMMIT;
