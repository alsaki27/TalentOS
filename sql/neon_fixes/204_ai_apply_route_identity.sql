-- Guarded preparation only. No backfill from current job data. Previously
-- approved grants must be re-reviewed because their source cannot be inferred.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE ai_apply_portal_grants ADD COLUMN IF NOT EXISTS source_observation_id uuid,
  ADD COLUMN IF NOT EXISTS posting_evidence jsonb,
  ADD COLUMN IF NOT EXISTS opening_key text;
ALTER TABLE browser_worker_queue_jobs ADD COLUMN IF NOT EXISTS portal_opening_key text;

CREATE OR REPLACE FUNCTION ai_apply_posting_evidence(j jobs, r job_application_routes)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('source',j.source_url,'apply',j.apply_url,'company',j.company,
    'role',j.title,'location',j.location,'posting',r.posting_key,'kind',r.route_kind,
    'method',r.observation_method,'authority',r.evidence_source,'platform',r.destination_platform_id);
$$;

-- Migration 203 allows only a revocation after INSERT, including these fields.
CREATE OR REPLACE FUNCTION ai_apply_pin_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT o.id, ai_apply_posting_evidence(j,r) INTO NEW.source_observation_id, NEW.posting_evidence
    FROM jobs j JOIN job_application_routes r ON r.job_id=j.id
    JOIN job_source_observations o ON o.job_id=j.id AND o.posting_key=r.posting_key AND o.source_url=r.source_url
    WHERE j.id=NEW.job_id AND r.id=NEW.route_id AND r.route_version=NEW.route_version
      AND r.source_url=coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),''))
      AND r.destination_status='verified' AND r.destination_url=NEW.destination
      AND r.route_kind IN ('external','direct_site') FOR SHARE OF j,r,o;
  IF NOT FOUND OR btrim(NEW.employer)='' OR btrim(NEW.requisition)='' THEN
    RAISE EXCEPTION 'Expected a reviewed posting, employer and requisition';
  END IF;
  -- Stable employer identity comes from approval. A company's display name,
  -- board URL or role title alone is never an identity.
  NEW.opening_key := jsonb_build_array(lower(btrim(NEW.employer)),lower(btrim(NEW.requisition)))::text;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ai_apply_pin_source ON ai_apply_portal_grants;
CREATE TRIGGER ai_apply_pin_source BEFORE INSERT ON ai_apply_portal_grants
  FOR EACH ROW EXECUTE FUNCTION ai_apply_pin_source();
CREATE INDEX IF NOT EXISTS ai_apply_grant_opening ON ai_apply_portal_grants(opening_key,candidate_id);
CREATE INDEX IF NOT EXISTS ai_apply_grant_destination ON ai_apply_portal_grants(destination);
CREATE INDEX IF NOT EXISTS ai_apply_route_destination ON job_application_routes(destination_url)
  WHERE destination_status='verified' AND destination_url IS NOT NULL;

CREATE OR REPLACE FUNCTION ai_apply_pin_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT g.opening_key INTO NEW.portal_opening_key FROM ai_apply_portal_grants g
    WHERE g.id=NEW.portal_access_id AND g.candidate_id=NEW.candidate_id AND g.application_id=NEW.application_id
      AND g.job_id=NEW.job_id AND g.route_id=NEW.application_route_id AND g.route_version=NEW.application_route_version
      AND g.destination=NEW.job_url AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() FOR SHARE;
  IF NEW.portal_opening_key IS NULL THEN RAISE EXCEPTION 'Missing opening identity'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ai_apply_pin_opening ON browser_worker_queue_jobs;
CREATE TRIGGER ai_apply_pin_opening BEFORE INSERT ON browser_worker_queue_jobs
  FOR EACH ROW WHEN (NEW.portal_access_id IS NOT NULL) EXECUTE FUNCTION ai_apply_pin_opening();

-- Last line of defence even when two transactions read the same snapshot.
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_one_opening_per_candidate
  ON browser_worker_queue_jobs(candidate_id,portal_opening_key)
  WHERE portal_opening_key IS NOT NULL AND status IN ('queued','leased','parked','prepared','submission_unknown','submitted');

CREATE OR REPLACE FUNCTION ai_apply_route_identity_issue(p_application uuid,p_request uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE g ai_apply_portal_grants%ROWTYPE;
DECLARE identity_issue CONSTANT text := 'application_route_identity_review';
BEGIN
  SELECT * INTO g FROM ai_apply_portal_grants WHERE application_id=p_application AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF g.opening_key IS NULL OR NOT EXISTS (
    SELECT FROM applications a JOIN jobs j ON j.id=a.job_id
    JOIN job_application_routes r ON r.id=g.route_id AND r.job_id=j.id
    JOIN job_source_observations o ON o.id=g.source_observation_id AND o.job_id=j.id
      AND o.posting_key=r.posting_key AND o.source_url=r.source_url
    WHERE a.id=p_application AND a.candidate_id=g.candidate_id AND a.job_id=g.job_id
      AND ai_apply_posting_evidence(j,r)=g.posting_evidence
      AND r.source_url=coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),''))
      AND r.posting_key=job_application_posting_key(r.source_url,o.source_page_verified)
      AND r.route_version=g.route_version AND r.destination_status='verified' AND r.destination_url=g.destination
      AND r.route_kind IN ('external','direct_site') AND r.observed_at<=g.approved_at
      AND ((r.evidence_source='background_verifier' AND r.observation_method='verified_final_main_frame_url')
        OR (r.evidence_source='staff_review' AND r.observation_method='staff_review'))
      AND NOT EXISTS (SELECT FROM job_application_route_cases c WHERE c.route_id=r.id AND c.status IN ('open','assigned')
        AND c.reason_code NOT IN ('application_route_worker_unavailable','application_route_platform_not_qualified',
          'application_route_duplicate'))
  ) THEN RETURN identity_issue; END IF;

  -- For structured portal keys a different requisition or tenant contradicts
  -- the reviewed identity. No title matching and no URL rewriting.
  IF g.adapter IN ('workday','lever','greenhouse') AND
     (split_part(job_application_posting_key(g.destination,true),':',1) IS DISTINCT FROM g.adapter OR
      split_part(job_application_posting_key(g.destination,true),':',3) IS DISTINCT FROM lower(g.requisition) OR
      split_part(split_part(job_application_posting_key(g.destination,true),':',2),'.',1) IS DISTINCT FROM lower(g.tenant))
    THEN RETURN identity_issue; END IF;
  IF EXISTS (SELECT FROM ai_apply_portal_grants peer
    WHERE peer.id<>g.id AND peer.revoked_at IS NULL AND peer.expires_at>now()
      AND (peer.destination=g.destination OR peer.opening_key=g.opening_key)
      AND (peer.opening_key IS DISTINCT FROM g.opening_key OR peer.tenant<>g.tenant OR peer.adapter<>g.adapter OR
        (peer.posting_evidence->>'company',peer.posting_evidence->>'role',peer.posting_evidence->>'location')
        IS DISTINCT FROM (g.posting_evidence->>'company',g.posting_evidence->>'role',g.posting_evidence->>'location')))
    THEN RETURN identity_issue; END IF;
  IF EXISTS (SELECT FROM job_application_routes peer JOIN jobs j ON j.id=peer.job_id
    WHERE peer.destination_url=g.destination AND peer.destination_status='verified' AND peer.id<>g.route_id
      AND (j.company,j.title,j.location) IS DISTINCT FROM
        (g.posting_evidence->>'company',g.posting_evidence->>'role',g.posting_evidence->>'location'))
    THEN RETURN identity_issue; END IF;

  IF EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.candidate_id=g.candidate_id AND q.id IS DISTINCT FROM p_request
      AND (q.portal_opening_key=g.opening_key OR q.job_id=g.job_id OR q.job_url=g.destination)
      AND (q.status IN ('queued','leased','parked','submission_unknown','submitted','prepared') OR
         (q.attempt>0 AND q.result->>'reason' IN ('worker_lease_expired','submission_unknown'))))
    OR EXISTS (SELECT FROM applications a WHERE a.candidate_id=g.candidate_id
      AND (a.job_id=g.job_id OR EXISTS (SELECT FROM ai_apply_portal_grants p WHERE p.application_id=a.id
        AND (p.opening_key=g.opening_key OR p.destination=g.destination))
        OR EXISTS (SELECT FROM job_application_routes p WHERE p.job_id=a.job_id
          AND p.destination_status='verified' AND p.destination_url=g.destination))
      AND (a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL OR
        EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)))
    THEN RETURN 'application_route_duplicate'; END IF;
  RETURN NULL;
END;
$$;

-- Keep the public entry point installed by 211 when this earlier migration
-- is replayed independently. It wraps the identity check with a durable hold.
DO $install$
BEGIN
  IF to_regprocedure('ai_visual_uncertain(uuid)') IS NULL THEN
    CREATE OR REPLACE FUNCTION ai_apply_route_issue(p_application uuid,p_request uuid DEFAULT NULL)
    RETURNS text LANGUAGE sql STABLE AS $identity$
      SELECT ai_apply_route_identity_issue(p_application,p_request)
    $identity$;
  END IF;
END;
$install$;
COMMIT;
