-- Opt-in permission journal for canonical preparation. Existing queue rows stay unpinned.
CREATE TABLE IF NOT EXISTS ai_apply_portal_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  route_id uuid NOT NULL,
  route_version bigint NOT NULL CHECK (route_version > 0),
  destination text NOT NULL CHECK (octet_length(destination) BETWEEN 12 AND 2048),
  adapter text NOT NULL CHECK (adapter IN ('greenhouse','lever','ashby','workday','paycom','paylocity')),
  tenant text NOT NULL,
  employer text NOT NULL,
  requisition text NOT NULL,
  region text NOT NULL,
  evidence text NOT NULL,
  approved_by uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  operations text[] NOT NULL CHECK (
    operations @> ARRAY['request','claim','navigate','prepare']::text[] AND
    operations <@ ARRAY['request','claim','navigate','redirect','frame','facts','resume','capture','prepare','upload','account','proof']::text[]
  ),
  source_authorized boolean NOT NULL DEFAULT false,
  candidate_authorized boolean NOT NULL DEFAULT false,
  account_consent boolean NOT NULL DEFAULT false,
  approved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  UNIQUE(application_id,version),
  CHECK (expires_at > approved_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_portal_grant_one_current
  ON ai_apply_portal_grants(application_id) WHERE revoked_at IS NULL;
ALTER TABLE browser_worker_queue_jobs ADD COLUMN IF NOT EXISTS portal_access_id uuid;
CREATE INDEX IF NOT EXISTS browser_worker_queue_grant ON browser_worker_queue_jobs(portal_access_id)
  WHERE portal_access_id IS NOT NULL;

CREATE OR REPLACE FUNCTION protect_ai_apply_portal_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
     (to_jsonb(OLD)-'revoked_at') IS DISTINCT FROM (to_jsonb(NEW)-'revoked_at') THEN
    RAISE EXCEPTION 'Portal approval is immutable. Revoke and issue another version.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS protect_ai_apply_portal_grant ON ai_apply_portal_grants;
CREATE TRIGGER protect_ai_apply_portal_grant BEFORE UPDATE ON ai_apply_portal_grants
  FOR EACH ROW EXECUTE FUNCTION protect_ai_apply_portal_grant();

CREATE OR REPLACE FUNCTION protect_ai_apply_portal_pin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.portal_access_id IS DISTINCT FROM OLD.portal_access_id THEN
    RAISE EXCEPTION 'An active request cannot change portal permission';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS protect_ai_apply_portal_pin ON browser_worker_queue_jobs;
CREATE TRIGGER protect_ai_apply_portal_pin BEFORE UPDATE OF portal_access_id ON browser_worker_queue_jobs
  FOR EACH ROW EXECUTE FUNCTION protect_ai_apply_portal_pin();
