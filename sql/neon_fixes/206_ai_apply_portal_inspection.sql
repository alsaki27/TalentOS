-- Optional. No grants or credentials are provisioned by this migration.
CREATE TABLE IF NOT EXISTS ai_apply_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES portal_discovery_cases(id) ON DELETE CASCADE,
  route_id uuid NOT NULL REFERENCES job_application_routes(id) ON DELETE CASCADE,
  route_version bigint NOT NULL CHECK (route_version > 0),
  posting text NOT NULL CHECK (octet_length(posting) BETWEEN 12 AND 2048),
  destination text NOT NULL CHECK (octet_length(destination) BETWEEN 12 AND 2048),
  employer_name text NOT NULL CHECK (length(employer_name) BETWEEN 1 AND 180),
  employer text NOT NULL, tenant text NOT NULL, requisition text NOT NULL, region text NOT NULL,
  version integer NOT NULL CHECK (version>0),
  credential_hash text NOT NULL UNIQUE CHECK (credential_hash ~ '^[a-f0-9]{64}$'),
  evidence text NOT NULL CHECK (length(evidence) BETWEEN 1 AND 128),
  approved_by uuid NOT NULL,
  source_authorized boolean NOT NULL DEFAULT false,
  approved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  run_id uuid, step smallint NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 7),
  result jsonb,
  UNIQUE(case_id,version),
  CHECK (expires_at > approved_at AND expires_at <= approved_at+interval '15 minutes'),
  CHECK ((run_id IS NULL) = (step=0)),
  CHECK (result IS NULL OR (step>=2 AND jsonb_typeof(result)='object'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_one_inspection
  ON ai_apply_inspections(case_id) WHERE revoked_at IS NULL AND result IS NULL;

CREATE OR REPLACE FUNCTION protect_ai_apply_inspection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR OLD.result IS NOT NULL OR
     (to_jsonb(OLD)-ARRAY['step','result','run_id','revoked_at']) IS DISTINCT FROM
       (to_jsonb(NEW)-ARRAY['step','result','run_id','revoked_at']) OR
     (OLD.run_id IS NOT NULL AND OLD.run_id IS DISTINCT FROM NEW.run_id) OR
     (NEW.revoked_at IS NOT NULL AND (to_jsonb(NEW)-'revoked_at') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at')) OR
     (NEW.revoked_at IS NULL AND NEW.step<>OLD.step+1) THEN
    RAISE EXCEPTION 'Inspection approval, run binding and finalized evidence are immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS protect_ai_apply_inspection ON ai_apply_inspections;
CREATE TRIGGER protect_ai_apply_inspection BEFORE UPDATE ON ai_apply_inspections
  FOR EACH ROW EXECUTE FUNCTION protect_ai_apply_inspection();
