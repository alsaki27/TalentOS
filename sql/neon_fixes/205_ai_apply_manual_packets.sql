-- No data backfill or switch changes. Keep holds effective on downgrade.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS ai_apply_manual_packets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES profiles(user_id),
  opening_key text,
  destination text,
  state text NOT NULL CHECK (state IN ('manual','candidate_action','proof_pending','released')),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_packet_by_application ON ai_apply_manual_packets(application_id) WHERE state<>'released';
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_packet_by_opening ON ai_apply_manual_packets(candidate_id,opening_key)
  WHERE state<>'released' AND opening_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_apply_packet_by_candidate ON ai_apply_manual_packets(candidate_id,job_id)
  WHERE state<>'released';

CREATE OR REPLACE FUNCTION ai_apply_packet_held(ticket uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM applications a JOIN ai_apply_manual_packets p ON p.state<>'released' AND
    (p.application_id=a.id OR (p.candidate_id=a.candidate_id AND (p.job_id=a.job_id OR
      EXISTS (SELECT FROM ai_apply_portal_grants g WHERE g.application_id=a.id
        AND (g.opening_key=p.opening_key OR g.destination=p.destination)) OR
      EXISTS (SELECT FROM job_application_routes r WHERE r.job_id=a.job_id AND r.destination_status='verified'
        AND r.destination_url=p.destination))))
    WHERE a.id=ticket);
$$;

-- Older clients and new clients with the UI disabled must both respect a
-- recorded hold. No worker may take over an unresolved human attempt.
CREATE OR REPLACE FUNCTION ai_apply_block_held_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ai_apply_packet_held(NEW.application_id) THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ai_apply_block_held_request ON browser_worker_queue_jobs;
CREATE TRIGGER ai_apply_block_held_request BEFORE INSERT ON browser_worker_queue_jobs
  FOR EACH ROW EXECUTE FUNCTION ai_apply_block_held_request();
COMMIT;
