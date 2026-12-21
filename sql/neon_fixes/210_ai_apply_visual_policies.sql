-- Recovery never broadens a portal grant. No policy is installed by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS ai_apply_visual_policies(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  access_id uuid NOT NULL REFERENCES ai_apply_portal_grants(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES browser_worker_queue_workers(id) ON DELETE CASCADE,
  playbook_id uuid NOT NULL REFERENCES portal_playbook_versions(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK(version>0),
  mode text NOT NULL CHECK(mode IN ('shadow','inspect','recover')),
  handler text NOT NULL CHECK(handler IN ('workday_menu_v1','greenhouse_school_v1')),
  model_revision text NOT NULL CHECK(model_revision='synthetic-v1'),
  hourly_cap integer NOT NULL CHECK(hourly_cap BETWEEN 1 AND 60),
  round_limit integer NOT NULL DEFAULT 3 CHECK(round_limit BETWEEN 1 AND 3),
  call_ms integer NOT NULL DEFAULT 6000 CHECK(call_ms BETWEEN 1 AND 6000),
  total_ms integer NOT NULL DEFAULT 20000 CHECK(total_ms BETWEEN call_ms AND 20000),
  ticket_limit integer NOT NULL DEFAULT 2 CHECK(ticket_limit BETWEEN 1 AND 2),
  approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK(expires_at>approved_at),
  revoked_by uuid, revoked_at timestamptz, CHECK((revoked_by IS NULL)=(revoked_at IS NULL)),
  UNIQUE(access_id,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_visual_current ON ai_apply_visual_policies(access_id) WHERE revoked_at IS NULL;

CREATE OR REPLACE FUNCTION protect_visual_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL OR
    (to_jsonb(OLD)-'revoked_by'-'revoked_at') IS DISTINCT FROM (to_jsonb(NEW)-'revoked_by'-'revoked_at') THEN
    RAISE EXCEPTION 'Visual policy is immutable. Revoke before issuing a new version.';
  END IF;
  NEW.revoked_at:=clock_timestamp();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS protect_visual_policy ON ai_apply_visual_policies;
CREATE TRIGGER protect_visual_policy BEFORE UPDATE ON ai_apply_visual_policies
  FOR EACH ROW EXECUTE FUNCTION protect_visual_policy();

-- References bind identity through the original queue job and the immutable
-- approval. No new candidate record, URLs, provider payloads or raw lease tokens.
CREATE TABLE IF NOT EXISTS ai_apply_visual_grants(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  attempt integer NOT NULL CHECK(attempt>0),
  policy_id uuid NOT NULL REFERENCES ai_apply_visual_policies(id) ON DELETE CASCADE,
  lease_hash text NOT NULL CHECK(lease_hash ~ '^[0-9a-f]{64}$'),
  profile_version text NOT NULL,
  step_fingerprints text[] NOT NULL,
  mode text NOT NULL CHECK(mode IN ('shadow','inspect','recover')),
  expires_at timestamptz NOT NULL,
  UNIQUE(request_id,attempt)
);
CREATE OR REPLACE FUNCTION reject_visual_rebinding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Visual grant is immutable'; END;
$$;
DROP TRIGGER IF EXISTS reject_visual_rebinding ON ai_apply_visual_grants;
CREATE TRIGGER reject_visual_rebinding BEFORE UPDATE ON ai_apply_visual_grants
  FOR EACH ROW EXECUTE FUNCTION reject_visual_rebinding();
COMMIT;
