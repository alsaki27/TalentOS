-- Additive. Existing requests, installations and their preparation contracts remain valid.
ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS advertised_candidate_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE browser_worker_queue_jobs
  ADD COLUMN IF NOT EXISTS queue_lane text NOT NULL DEFAULT 'manual' CHECK (queue_lane IN ('manual','ai_apply')),
  ADD COLUMN IF NOT EXISTS started_at timestamptz;
CREATE INDEX IF NOT EXISTS browser_worker_ai_application_latest
  ON browser_worker_queue_jobs(application_id, created_at DESC, id DESC) WHERE queue_lane = 'ai_apply';

-- A reviewed ticket stays visible to staff until a pinned worker request exists. The
-- outbox row is stored by the same statement and transaction as the review approval.
CREATE TABLE IF NOT EXISTS browser_worker_queue_handoffs (
  application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL DEFAULT 'review_handoff_pending'
);
CREATE INDEX IF NOT EXISTS browser_worker_queue_pending_review
  ON browser_worker_queue_handoffs(created_at,application_id) WHERE reason='review_handoff_pending';
CREATE TABLE IF NOT EXISTS browser_worker_queue_routing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL, idempotency_key text NOT NULL, reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(application_id,requested_by,idempotency_key)
);
CREATE INDEX IF NOT EXISTS browser_worker_queue_routing_history
  ON browser_worker_queue_routing_events(application_id,created_at DESC,id DESC);

CREATE OR REPLACE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at','result','result_hash','completed_at','started_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at','result','result_hash','completed_at','started_at']) THEN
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
  RETURN NEW;
END;
$$;
