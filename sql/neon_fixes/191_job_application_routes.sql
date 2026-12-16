BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Keep one server-owned registry. Migration 189 already introduced the stable
-- job_platforms IDs and jobs.listing_platform_id source tag.
ALTER TABLE job_platforms
  ADD COLUMN IF NOT EXISTS path_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS worker_family text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS registry_version text NOT NULL DEFAULT 'job-platform-v1';

DO $$ BEGIN
  IF to_regclass('job_easy_apply_rechecks') IS NOT NULL THEN
    ALTER TABLE job_easy_apply_rechecks ADD COLUMN IF NOT EXISTS route_version_at_claim bigint;
  END IF;
END $$;

-- Canonical identity for a real original posting. The four preexisting keys
-- retain their old spelling so job_easy_apply_checks remain addressable. The
-- ATS matchers only accept known job-page URL shapes; generic exact-URL keys
-- require both a job path and an ID-shaped segment.
CREATE OR REPLACE FUNCTION job_application_posting_key(posting_url text, verified_job_page boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  raw text := btrim(posting_url);
  authority text;
  host text;
  path text;
  query_string text;
  platform_key text;
  legacy_key text;
  posting_id text;
  company_key text;
  url_parts text[];
  exact_url text;
BEGIN
  IF raw IS NULL OR raw = '' OR length(raw) > 2048 OR raw ~ '[[:cntrl:]]' THEN RETURN NULL; END IF;
  authority := substring(raw from '^https://([^/?#]+)');
  IF authority IS NULL OR authority = '' OR position('@' in authority) > 0 OR position('%' in authority) > 0 OR position(chr(92) in authority) > 0 OR
     authority !~ '^[A-Za-z0-9.-]+(:443)?$' THEN RETURN NULL; END IF;
  host := lower(regexp_replace(authority, ':443$', ''));
  IF host LIKE '.%' OR host LIKE '%.' OR host LIKE '%..%' THEN RETURN NULL; END IF;
  path := split_part(split_part(substring(raw from length('https://' || authority) + 1), '?', 1), '#', 1);
  IF path = '' THEN path := '/'; END IF;
  query_string := CASE WHEN position('?' in raw) > 0 THEN split_part(split_part(raw, '?', 2), '#', 1) ELSE '' END;

  legacy_key := job_easy_apply_posting_key(raw);
  IF legacy_key IS NOT NULL THEN RETURN legacy_key; END IF;

  IF host = 'greenhouse.io' OR host LIKE '%.greenhouse.io' THEN
    url_parts := regexp_match(path, '/([^/]+)/jobs/([0-9]+)/?$');
    IF url_parts IS NOT NULL THEN
      company_key := url_parts[1]; posting_id := url_parts[2];
      RETURN 'greenhouse:' || lower(company_key) || ':' || posting_id;
    END IF;
  END IF;
  IF host = 'lever.co' OR host LIKE '%.lever.co' THEN
    url_parts := regexp_match(path, '/([^/]+)/([0-9A-Fa-f-]{20,})(/apply)?/?$');
    IF url_parts IS NOT NULL THEN
      company_key := url_parts[1]; posting_id := url_parts[2];
      RETURN 'lever:' || lower(company_key) || ':' || lower(posting_id);
    END IF;
  END IF;
  IF host = 'smartrecruiters.com' OR host LIKE '%.smartrecruiters.com' THEN
    url_parts := regexp_match(path, '/([^/]+)/([0-9]{6,})(-|/|$)');
    IF url_parts IS NOT NULL THEN
      company_key := url_parts[1]; posting_id := url_parts[2];
      RETURN 'smartrecruiters:' || lower(company_key) || ':' || posting_id;
    END IF;
  END IF;
  IF host IN ('hiring.cafe','hiringcafe.com') OR host LIKE '%.hiring.cafe' OR host LIKE '%.hiringcafe.com' THEN
    url_parts := regexp_match(path, '/job/([^/]+)-([a-z0-9]{16})/?$');
    IF url_parts IS NOT NULL THEN RETURN 'hiringcafe:' || lower(url_parts[2]); END IF;
    url_parts := regexp_match(path, '/(job|viewjob)/([^/?#]+)/?$');
    IF url_parts IS NOT NULL AND host <> 'hiringcafe.com' THEN RETURN 'hiringcafe:' || lower(url_parts[2]); END IF;
  END IF;

  SELECT p.id INTO platform_key FROM job_platforms p
    CROSS JOIN LATERAL unnest(p.domains) AS d(domain)
   WHERE host = d.domain OR host LIKE '%.' || d.domain
   ORDER BY length(d.domain) DESC LIMIT 1;
  IF platform_key = 'workday' AND path ~* '/job/[^/]+/[^/]+_(JR|R)[A-Z0-9]+' THEN
    url_parts := regexp_match(path, '_((JR|R)[A-Za-z0-9_-]+)');
    IF url_parts IS NOT NULL THEN RETURN 'workday:' || host || ':' || lower(url_parts[1]); END IF;
  END IF;

  -- Unknown-host fallback is intentionally exact: it never collapses by title,
  -- company, identityUrls, tracking-stripped guesses, or an unverified homepage.
  IF platform_key IS NULL AND NOT verified_job_page THEN RETURN NULL; END IF;
  IF path ~* '/(search|job-search|jobs-search|search-jobs)(/|$)' OR path ~* '/jobs/(search|results)(/|$)' THEN RETURN NULL; END IF;
  IF path !~* '/(job|jobs|position|positions|vacancy|vacancies|requisition|opportunity|opportunities|career|careers)/' OR
     path !~* '([0-9]{5,}|[0-9a-f]{8}-[0-9a-f-]{27}|_[A-Z]{1,5}[0-9]{4,})(/|$|-)' THEN
    RETURN NULL;
  END IF;
  exact_url := host || path || CASE WHEN query_string <> '' THEN '?' || query_string ELSE '' END;
  RETURN 'url:' || md5(exact_url);
END;
$$;

CREATE TABLE IF NOT EXISTS job_source_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  posting_key text NOT NULL,
  source_url text NOT NULL CHECK (length(source_url) <= 2048),
  source_url_hash text NOT NULL,
  source_platform_id text REFERENCES job_platforms(id),
  source_channel text,
  source_page_verified boolean NOT NULL DEFAULT false,
  backfill_run_id uuid,
  classification_status text NOT NULL CHECK (classification_status IN ('known','unknown','review','fallback')),
  classification_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_observed_at timestamptz NOT NULL DEFAULT now(),
  last_observed_at timestamptz NOT NULL DEFAULT now(),
  observation_count integer NOT NULL DEFAULT 1 CHECK (observation_count > 0),
  UNIQUE (job_id, posting_key, source_url_hash)
);
CREATE INDEX IF NOT EXISTS idx_job_source_observations_posting
  ON job_source_observations(job_id, posting_key, last_observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_source_observations_platform
  ON job_source_observations(source_platform_id, last_observed_at DESC);

CREATE TABLE IF NOT EXISTS job_application_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  posting_key text NOT NULL,
  source_url text NOT NULL CHECK (length(source_url) <= 2048),
  route_kind text NOT NULL CHECK (route_kind IN ('board_native','direct_site','external','closed','unknown')),
  destination_url text,
  destination_platform_id text REFERENCES job_platforms(id),
  destination_status text NOT NULL CHECK (destination_status IN ('verified','unresolved','review','stale','none')),
  observation_method text NOT NULL,
  evidence_source text NOT NULL,
  observed_at timestamptz NOT NULL,
  route_version bigint NOT NULL DEFAULT 0 CHECK (route_version >= 0),
  last_observation_id uuid,
  backfill_run_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, posting_key),
  CHECK (destination_url IS NULL OR
    (length(destination_url) <= 2048 AND destination_url ~ '^https://[^/?#]+/[^[:space:]]*' AND
      destination_url !~ '[@[:cntrl:]]')),
  CHECK (destination_status <> 'verified' OR
    ((route_kind = 'board_native' AND destination_url IS NULL) OR
      (route_kind IN ('external','direct_site') AND destination_url IS NOT NULL))),
  CHECK (route_kind <> 'board_native' OR destination_url IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_job_application_routes_review
  ON job_application_routes(destination_status, updated_at DESC)
  WHERE destination_status IN ('unresolved','review','stale');
CREATE INDEX IF NOT EXISTS idx_job_application_routes_destination_platform
  ON job_application_routes(destination_platform_id, destination_status);

CREATE TABLE IF NOT EXISTS job_application_route_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  route_id uuid REFERENCES job_application_routes(id) ON DELETE SET NULL,
  posting_key text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  actor_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  route_kind text NOT NULL CHECK (route_kind IN ('board_native','direct_site','external','closed','unknown')),
  candidate_destination_url text,
  destination_platform_id text REFERENCES job_platforms(id),
  destination_status text NOT NULL CHECK (destination_status IN ('verified','unresolved','review','stale','none')),
  observation_method text NOT NULL,
  evidence_source text NOT NULL,
  reason_code text,
  observed_at timestamptz NOT NULL,
  expected_route_version bigint,
  outcome text NOT NULL CHECK (outcome IN ('accepted','idempotent','needs_review','stale','rejected')),
  backfill_run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, posting_key, idempotency_key),
  CHECK (candidate_destination_url IS NULL OR
    (length(candidate_destination_url) <= 2048 AND candidate_destination_url ~ '^https://[^/?#]+/[^[:space:]]*' AND
      candidate_destination_url !~ '[@[:cntrl:]]'))
);
CREATE INDEX IF NOT EXISTS idx_job_application_route_observations_route
  ON job_application_route_observations(route_id, created_at DESC);

CREATE TABLE IF NOT EXISTS job_application_route_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES job_application_routes(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  posting_key text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','resolved','rejected')),
  owner_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reason_code text NOT NULL,
  latest_observation_id uuid REFERENCES job_application_route_observations(id) ON DELETE SET NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  backfill_run_id uuid,
  UNIQUE (route_id)
);
CREATE INDEX IF NOT EXISTS idx_job_application_route_cases_queue
  ON job_application_route_cases(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS job_application_route_case_ownership_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES job_application_route_cases(id) ON DELETE CASCADE,
  route_id uuid NOT NULL REFERENCES job_application_routes(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('claim','release')),
  previous_owner_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  new_owner_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 8 AND 500),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  route_version bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(case_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_job_application_route_case_ownership_events_case
  ON job_application_route_case_ownership_events(case_id,created_at DESC);

-- Aggregate unfamiliar application destinations into one durable staff task
-- per known platform or normalized public host, while retaining the distinct
-- route case for every affected posting.
CREATE TABLE IF NOT EXISTS job_application_platform_onboarding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_key text NOT NULL UNIQUE,
  destination_platform_id text REFERENCES job_platforms(id),
  observed_host text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ready','rejected')),
  reason_code text NOT NULL,
  representative_job_id uuid REFERENCES jobs(id) ON DELETE SET NULL,
  representative_route_id uuid REFERENCES job_application_routes(id) ON DELETE SET NULL,
  owner_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_job_application_platform_onboarding_queue
  ON job_application_platform_onboarding(status,updated_at DESC);

CREATE TABLE IF NOT EXISTS job_application_platform_onboarding_routes (
  onboarding_id uuid NOT NULL REFERENCES job_application_platform_onboarding(id) ON DELETE CASCADE,
  route_id uuid NOT NULL REFERENCES job_application_routes(id) ON DELETE CASCADE,
  case_id uuid REFERENCES job_application_route_cases(id) ON DELETE SET NULL,
  first_observed_at timestamptz NOT NULL DEFAULT now(),
  last_observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (onboarding_id,route_id)
);

CREATE TABLE IF NOT EXISTS job_application_platform_onboarding_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id uuid NOT NULL REFERENCES job_application_platform_onboarding(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  from_status text,
  to_status text NOT NULL CHECK (to_status IN ('open','ready','rejected')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE job_application_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_route_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_route_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_route_case_ownership_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_platform_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_platform_onboarding_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_application_platform_onboarding_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_source_observations ENABLE ROW LEVEL SECURITY;

-- Capture only the actual primary source URL (or the apply URL if source is
-- absent). Duplicate capture code can explicitly record its actual incoming
-- source URL; identityUrls are never read by these functions.
DROP TRIGGER IF EXISTS jobs_capture_source_observation ON jobs;
DROP FUNCTION IF EXISTS record_job_source_observation(uuid,text,text,boolean);
CREATE FUNCTION record_job_source_observation(p_job_id uuid, p_source_url text DEFAULT NULL,
  p_source_channel text DEFAULT NULL, p_verified_job_page boolean DEFAULT false, p_backfill_run_id uuid DEFAULT NULL)
RETURNS TABLE(source_observation_id uuid, observed_posting_key text) LANGUAGE plpgsql AS $$
DECLARE job_row jobs%ROWTYPE;
DECLARE posting_url text;
DECLARE key_value text;
DECLARE observation_id uuid;
DECLARE platform_fields jsonb;
BEGIN
  SELECT * INTO job_row FROM jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  posting_url := COALESCE(NULLIF(btrim(p_source_url),''), NULLIF(btrim(job_row.source_url),''), NULLIF(btrim(job_row.apply_url),''));
  key_value := job_application_posting_key(posting_url,p_verified_job_page);
  IF key_value IS NULL THEN RETURN; END IF;
  platform_fields := classify_job_platform_fields(posting_url,NULL,NULL);
  INSERT INTO job_source_observations(job_id,posting_key,source_url,source_url_hash,source_platform_id,source_channel,backfill_run_id,
      source_page_verified,classification_status,classification_evidence)
  VALUES(job_row.id,key_value,posting_url,md5(posting_url),platform_fields->>'listing_platform_id',COALESCE(p_source_channel,job_row.source),p_backfill_run_id,
      p_verified_job_page,COALESCE(platform_fields->>'listing_platform_status','unknown'),COALESCE(platform_fields->'listing_platform_evidence','{}'::jsonb))
  ON CONFLICT(job_id,posting_key,source_url_hash) DO UPDATE SET
      last_observed_at=now(),observation_count=job_source_observations.observation_count+1,
      source_page_verified=job_source_observations.source_page_verified OR EXCLUDED.source_page_verified,
      backfill_run_id=NULL
  RETURNING id INTO observation_id;
  RETURN QUERY SELECT observation_id,key_value;
END;
$$;

CREATE OR REPLACE FUNCTION capture_job_source_observation_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.source_url IS DISTINCT FROM OLD.source_url OR NEW.apply_url IS DISTINCT FROM OLD.apply_url THEN
    PERFORM record_job_source_observation(NEW.id, NULL);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS jobs_capture_source_observation ON jobs;
CREATE TRIGGER jobs_capture_source_observation
AFTER INSERT OR UPDATE OF source_url,apply_url ON jobs
FOR EACH ROW EXECUTE FUNCTION capture_job_source_observation_trigger();

CREATE OR REPLACE FUNCTION reconcile_job_platform_source(p_job_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE job_row jobs%ROWTYPE;
DECLARE fields jsonb;
BEGIN
  SELECT * INTO job_row FROM jobs WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  fields := classify_job_platform_fields(job_row.source_url,job_row.apply_url,job_row.source);
  UPDATE jobs SET
    listing_platform_id = CASE WHEN listing_platform_source='manual_override' THEN listing_platform_id ELSE fields->>'listing_platform_id' END,
    listing_platform_source = CASE WHEN listing_platform_source='manual_override' THEN listing_platform_source ELSE fields->>'listing_platform_source' END,
    listing_platform_status = CASE WHEN listing_platform_source='manual_override' THEN listing_platform_status ELSE fields->>'listing_platform_status' END,
    listing_platform_evidence = CASE WHEN listing_platform_source='manual_override' THEN listing_platform_evidence ELSE fields->'listing_platform_evidence' END,
    application_platform_id = fields->>'application_platform_id',
    application_platform_status = fields->>'application_platform_status',
    application_platform_evidence = fields->'application_platform_evidence'
  WHERE id=p_job_id;
  PERFORM record_job_source_observation(p_job_id,NULL);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION job_application_https_url_is_valid(url_value text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE authority text;
DECLARE host text;
BEGIN
  IF url_value IS NULL OR btrim(url_value) <> url_value OR length(url_value) > 2048 OR url_value ~ '[[:cntrl:]]' THEN RETURN false; END IF;
  authority := substring(url_value from '^https://([^/?#]+)');
  IF authority IS NULL OR authority = '' OR position('@' in authority) > 0 OR position('%' in authority) > 0 OR
     position(chr(92) in authority) > 0 OR authority !~ '^[A-Za-z0-9.-]+(:443)?$' THEN RETURN false; END IF;
  host := lower(regexp_replace(authority, ':443$', ''));
  IF host LIKE '.%' OR host LIKE '%.' OR host LIKE '%..%' OR host IN ('localhost','localhost.localdomain') OR
     host LIKE '%.localhost' OR host LIKE '%.local' OR host LIKE '%.internal' OR host ~ '^[0-9.]+$' THEN RETURN false; END IF;
  IF host ~ '(^|\.)(local|internal|test|example|invalid)$' THEN RETURN false; END IF;
  RETURN url_value ~ '^https://[^/?#]+/[^[:space:]]*' AND url_value !~ '[@[:cntrl:]]';
END;
$$;

CREATE OR REPLACE FUNCTION observe_job_application_platform_onboarding()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE observation job_application_route_observations%ROWTYPE;
DECLARE host_value text;
DECLARE known_platform text;
DECLARE stable_key text;
DECLARE onboarding_id uuid;
DECLARE created_id uuid;
BEGIN
  IF NEW.last_observation_id IS NULL OR NEW.destination_status='none' THEN RETURN NEW; END IF;
  SELECT * INTO observation FROM job_application_route_observations o WHERE o.id=NEW.last_observation_id;
  IF NOT FOUND OR observation.route_kind NOT IN ('external','direct_site') OR
     observation.candidate_destination_url IS NULL OR
     NOT job_application_https_url_is_valid(observation.candidate_destination_url) THEN RETURN NEW; END IF;
  host_value := lower(regexp_replace(substring(observation.candidate_destination_url from '^https://([^/?#]+)'), ':443$', ''));
  SELECT p.id INTO known_platform FROM job_platforms p
   WHERE p.id=observation.destination_platform_id AND p.is_fallback IS NOT TRUE;
  stable_key := CASE WHEN known_platform IS NOT NULL THEN 'platform:'||known_platform ELSE 'host:'||host_value END;
  INSERT INTO job_application_platform_onboarding(onboarding_key,destination_platform_id,observed_host,reason_code,
      representative_job_id,representative_route_id,evidence)
  VALUES(stable_key,known_platform,host_value,
      CASE WHEN known_platform IS NULL THEN 'unrecognized_destination_platform' ELSE 'destination_platform_discovered' END,
      NEW.job_id,NEW.id,jsonb_build_object('route_kind',NEW.route_kind,'evidence_source',observation.evidence_source))
  ON CONFLICT(onboarding_key) DO NOTHING
  RETURNING id INTO created_id;
  IF created_id IS NOT NULL THEN
    onboarding_id := created_id;
    INSERT INTO job_application_platform_onboarding_events(onboarding_id,to_status,reason)
      VALUES(onboarding_id,'open','Destination host observed for route onboarding');
  ELSE
    SELECT b.id INTO onboarding_id FROM job_application_platform_onboarding b WHERE b.onboarding_key=stable_key FOR UPDATE;
    UPDATE job_application_platform_onboarding b SET updated_at=now(),
      representative_job_id=COALESCE(b.representative_job_id,NEW.job_id),
      representative_route_id=COALESCE(b.representative_route_id,NEW.id),
      evidence=b.evidence||jsonb_build_object('route_kind',NEW.route_kind,'evidence_source',observation.evidence_source)
     WHERE b.id=onboarding_id;
  END IF;
  INSERT INTO job_application_platform_onboarding_routes(onboarding_id,route_id)
    VALUES(onboarding_id,NEW.id)
  ON CONFLICT ON CONSTRAINT job_application_platform_onboarding_routes_pkey DO UPDATE SET last_observed_at=now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS job_application_route_onboarding_observation ON job_application_routes;
CREATE TRIGGER job_application_route_onboarding_observation
AFTER INSERT OR UPDATE OF last_observation_id,destination_url,destination_status ON job_application_routes
FOR EACH ROW EXECUTE FUNCTION observe_job_application_platform_onboarding();

CREATE OR REPLACE FUNCTION attach_job_application_route_case_to_onboarding()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE job_application_platform_onboarding_routes l SET case_id=NEW.id
   WHERE l.route_id=NEW.route_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS job_application_route_case_onboarding_link ON job_application_route_cases;
CREATE TRIGGER job_application_route_case_onboarding_link
AFTER INSERT OR UPDATE OF route_id ON job_application_route_cases
FOR EACH ROW EXECUTE FUNCTION attach_job_application_route_case_to_onboarding();

CREATE OR REPLACE FUNCTION resolve_job_application_platform_onboarding(
  p_onboarding_id uuid,p_actor_user_id uuid,p_status text,p_reason text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE current_status text;
BEGIN
  IF p_status NOT IN ('ready','rejected') OR p_actor_user_id IS NULL OR p_reason IS NULL OR
     length(btrim(p_reason)) NOT BETWEEN 5 AND 500 THEN RETURN false; END IF;
  SELECT b.status INTO current_status FROM job_application_platform_onboarding b
   WHERE b.id=p_onboarding_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE job_application_platform_onboarding SET status=p_status,owner_user_id=p_actor_user_id,
    reason_code=btrim(p_reason),updated_at=now(),resolved_at=now() WHERE id=p_onboarding_id;
  INSERT INTO job_application_platform_onboarding_events(onboarding_id,actor_user_id,from_status,to_status,reason)
    VALUES(p_onboarding_id,p_actor_user_id,current_status,p_status,btrim(p_reason));
  RETURN true;
END;
$$;

-- Case ownership is a self-claim/release operation. All writes lock in the
-- common job -> route -> case order and compare both the displayed route
-- version and displayed owner before mutating.
CREATE OR REPLACE FUNCTION mutate_job_application_route_case_ownership(
  p_case_id uuid,p_actor_user_id uuid,p_action text,p_expected_route_version bigint,
  p_expected_owner_user_id uuid,p_reason text,p_idempotency_key text,p_request_digest text)
RETURNS TABLE(outcome text,case_id uuid,route_id uuid,owner_user_id uuid,route_version bigint)
LANGUAGE plpgsql AS $$
DECLARE case_job_id uuid;
DECLARE case_route_id uuid;
DECLARE locked_job_id uuid;
DECLARE current_route job_application_routes%ROWTYPE;
DECLARE current_case job_application_route_cases%ROWTYPE;
DECLARE prior_event job_application_route_case_ownership_events%ROWTYPE;
DECLARE next_owner uuid;
BEGIN
  IF p_action NOT IN ('claim','release') OR p_actor_user_id IS NULL OR
     p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 8 AND 500 OR
     p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,200}$' OR
     p_request_digest !~ '^[a-f0-9]{64}$' OR p_expected_route_version IS NULL OR p_expected_route_version < 0 THEN
    RETURN QUERY SELECT 'rejected',p_case_id,NULL::uuid,NULL::uuid,NULL::bigint; RETURN;
  END IF;
  SELECT c.job_id,c.route_id INTO case_job_id,case_route_id
    FROM job_application_route_cases c WHERE c.id=p_case_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,NULL::uuid,NULL::uuid,NULL::bigint; RETURN; END IF;
  SELECT j.id INTO locked_job_id FROM jobs j WHERE j.id=case_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,case_route_id,NULL::uuid,NULL::bigint; RETURN; END IF;
  SELECT r.* INTO current_route FROM job_application_routes r
   WHERE r.id=case_route_id AND r.job_id=case_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,case_route_id,NULL::uuid,NULL::bigint; RETURN; END IF;
  SELECT c.* INTO current_case FROM job_application_route_cases c
   WHERE c.id=p_case_id AND c.route_id=current_route.id AND c.job_id=case_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,NULL::uuid,current_route.route_version; RETURN; END IF;

  SELECT e.* INTO prior_event FROM job_application_route_case_ownership_events e
   WHERE e.case_id=p_case_id AND e.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF prior_event.request_digest=p_request_digest AND prior_event.action=p_action AND prior_event.actor_user_id=p_actor_user_id THEN
      RETURN QUERY SELECT 'idempotent',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
    END IF;
    RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
  END IF;

  IF current_route.route_version IS DISTINCT FROM p_expected_route_version OR
     current_case.owner_user_id IS DISTINCT FROM p_expected_owner_user_id OR
     current_case.status NOT IN ('open','assigned') THEN
    RETURN QUERY SELECT 'stale',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
  END IF;
  IF p_action='claim' THEN
    IF current_case.owner_user_id IS NOT NULL THEN
      IF current_case.owner_user_id=p_actor_user_id THEN
        RETURN QUERY SELECT 'idempotent',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
      END IF;
      RETURN QUERY SELECT 'stale',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
    END IF;
    next_owner := p_actor_user_id;
  ELSE
    IF current_case.owner_user_id IS DISTINCT FROM p_actor_user_id THEN
      RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,current_case.owner_user_id,current_route.route_version; RETURN;
    END IF;
    next_owner := NULL;
  END IF;

  UPDATE job_application_route_cases c SET owner_user_id=next_owner,
      status=CASE WHEN p_action='claim' THEN 'assigned' ELSE 'open' END,
      resolved_at=NULL,updated_at=now(),backfill_run_id=NULL
   WHERE c.id=p_case_id;
  INSERT INTO job_application_route_case_ownership_events(case_id,route_id,actor_user_id,action,
      previous_owner_user_id,new_owner_user_id,reason,idempotency_key,request_digest,route_version)
  VALUES(p_case_id,current_route.id,p_actor_user_id,p_action,current_case.owner_user_id,next_owner,
      btrim(p_reason),p_idempotency_key,p_request_digest,current_route.route_version);
  RETURN QUERY SELECT 'accepted',p_case_id,current_route.id,next_owner,current_route.route_version;
END;
$$;

-- Staff corrections are proposals, never direct route writes. The proposed
-- observation becomes the case's exact latest item and route_version advances
-- immediately, which blocks dispatch/pinned attempts until a separate approval.
CREATE OR REPLACE FUNCTION propose_job_application_route_correction(
  p_case_id uuid,p_actor_user_id uuid,p_expected_route_version bigint,
  p_expected_latest_observation_id uuid,p_route_kind text,p_destination_url text,
  p_reason text,p_idempotency_key text,p_request_digest text)
RETURNS TABLE(outcome text,case_id uuid,route_id uuid,observation_id uuid,posting_key text,
  route_version bigint,destination_status text)
LANGUAGE plpgsql AS $$
DECLARE case_job_id uuid;
DECLARE case_route_id uuid;
DECLARE locked_job_id uuid;
DECLARE current_route job_application_routes%ROWTYPE;
DECLARE current_case job_application_route_cases%ROWTYPE;
DECLARE prior_observation job_application_route_observations%ROWTYPE;
DECLARE candidate_platform text;
DECLARE new_observation_id uuid;
DECLARE next_version bigint;
BEGIN
  IF p_actor_user_id IS NULL OR p_route_kind NOT IN ('external','direct_site') OR
     p_destination_url IS NULL OR NOT job_application_https_url_is_valid(p_destination_url) OR
     p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 8 AND 500 OR
     p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,200}$' OR
     p_request_digest !~ '^[a-f0-9]{64}$' OR p_expected_route_version IS NULL OR p_expected_route_version < 0 THEN
    RETURN QUERY SELECT 'rejected',p_case_id,NULL::uuid,NULL::uuid,NULL::text,NULL::bigint,NULL::text; RETURN;
  END IF;
  SELECT c.job_id,c.route_id INTO case_job_id,case_route_id
    FROM job_application_route_cases c WHERE c.id=p_case_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,NULL::uuid,NULL::uuid,NULL::text,NULL::bigint,NULL::text; RETURN; END IF;
  SELECT j.id INTO locked_job_id FROM jobs j WHERE j.id=case_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,case_route_id,NULL::uuid,NULL::text,NULL::bigint,NULL::text; RETURN; END IF;
  SELECT r.* INTO current_route FROM job_application_routes r
   WHERE r.id=case_route_id AND r.job_id=case_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',p_case_id,case_route_id,NULL::uuid,NULL::text,NULL::bigint,NULL::text; RETURN; END IF;
  SELECT c.* INTO current_case FROM job_application_route_cases c
   WHERE c.id=p_case_id AND c.route_id=current_route.id AND c.job_id=case_job_id FOR UPDATE;
  IF NOT FOUND OR current_case.status NOT IN ('open','assigned') THEN
    RETURN QUERY SELECT 'stale',p_case_id,current_route.id,NULL::uuid,current_route.posting_key,current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  IF current_case.owner_user_id IS DISTINCT FROM p_actor_user_id THEN
    RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,NULL::uuid,current_route.posting_key,current_route.route_version,current_route.destination_status; RETURN;
  END IF;

  SELECT o.* INTO prior_observation FROM job_application_route_observations o
   WHERE o.job_id=case_job_id AND o.posting_key=current_route.posting_key AND o.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF prior_observation.request_digest=p_request_digest AND prior_observation.route_id=current_route.id AND
       prior_observation.evidence_source='staff_correction' THEN
      RETURN QUERY SELECT 'idempotent',p_case_id,current_route.id,prior_observation.id,current_route.posting_key,
        current_route.route_version,current_route.destination_status; RETURN;
    END IF;
    RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,NULL::uuid,current_route.posting_key,
      current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  IF current_route.route_version IS DISTINCT FROM p_expected_route_version OR
     current_case.latest_observation_id IS DISTINCT FROM p_expected_latest_observation_id THEN
    RETURN QUERY SELECT 'stale',p_case_id,current_route.id,NULL::uuid,current_route.posting_key,
      current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  IF p_route_kind='direct_site' AND
     job_application_posting_key(p_destination_url,true) IS DISTINCT FROM current_route.posting_key THEN
    RETURN QUERY SELECT 'rejected',p_case_id,current_route.id,NULL::uuid,current_route.posting_key,
      current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  candidate_platform := job_platform_match_host(job_platform_host(p_destination_url));
  INSERT INTO job_application_route_observations(job_id,route_id,posting_key,idempotency_key,request_digest,
      actor_user_id,route_kind,candidate_destination_url,destination_platform_id,destination_status,
      observation_method,evidence_source,reason_code,observed_at,expected_route_version,outcome)
  VALUES(case_job_id,current_route.id,current_route.posting_key,p_idempotency_key,p_request_digest,p_actor_user_id,
      p_route_kind,p_destination_url,candidate_platform,'review','staff_correction','staff_correction',btrim(p_reason),now(),
      p_expected_route_version,'needs_review')
  RETURNING id INTO new_observation_id;
  UPDATE job_application_routes r SET destination_status='review',route_version=r.route_version+1,
      last_observation_id=new_observation_id,updated_at=now(),backfill_run_id=NULL
   WHERE r.id=current_route.id RETURNING r.route_version INTO next_version;
  UPDATE job_application_route_cases c SET status=CASE WHEN c.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
      reason_code='staff_proposed_route_correction',latest_observation_id=new_observation_id,
      evidence=c.evidence||jsonb_build_object('proposed_route_kind',p_route_kind,'reason',btrim(p_reason)),
      updated_at=now(),resolved_at=NULL,backfill_run_id=NULL
   WHERE c.id=p_case_id;
  RETURN QUERY SELECT 'needs_review',p_case_id,current_route.id,new_observation_id,current_route.posting_key,
    next_version,'review'::text;
END;
$$;

CREATE OR REPLACE FUNCTION record_job_application_route_observation(
  p_job_id uuid,
  p_source_observation_id uuid,
  p_route_kind text,
  p_candidate_destination_url text,
  p_observation_method text,
  p_evidence_source text,
  p_observed_at timestamptz,
  p_reason_code text,
  p_idempotency_key text,
  p_request_digest text,
  p_actor_user_id uuid,
  p_expected_route_version bigint,
  p_trusted_route_evidence boolean
)
RETURNS TABLE(outcome text, posting_key text, route_id uuid, route_version bigint, destination_status text)
LANGUAGE plpgsql AS $$
DECLARE
  locked_job uuid;
  source_row job_source_observations%ROWTYPE;
  current_route job_application_routes%ROWTYPE;
  prior_observation job_application_route_observations%ROWTYPE;
  resolved_platform text;
  next_status text;
  next_route_id uuid;
  next_version bigint;
  observation_id uuid;
  changed boolean;
  stale boolean;
  weak_unknown_absence boolean;
  url_key text;
BEGIN
  IF p_route_kind NOT IN ('board_native','direct_site','external','closed','unknown') OR
     p_observation_method IS NULL OR length(p_observation_method) NOT BETWEEN 1 AND 80 OR
     p_evidence_source IS NULL OR length(p_evidence_source) NOT BETWEEN 1 AND 80 OR
     p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 8 AND 200 OR
     p_request_digest !~ '^[a-f0-9]{64}$' OR p_observed_at IS NULL THEN
    RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;
  IF p_candidate_destination_url IS NOT NULL AND NOT job_application_https_url_is_valid(p_candidate_destination_url) THEN
    RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;
  IF (p_route_kind IN ('external','direct_site') AND p_candidate_destination_url IS NULL AND p_trusted_route_evidence) OR
     (p_route_kind='board_native' AND p_candidate_destination_url IS NOT NULL) OR
     (p_route_kind='closed' AND p_candidate_destination_url IS NOT NULL) THEN
    RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;

  -- Serialize all route observations by job before checking idempotency or a
  -- possibly absent route row. This avoids concurrent unique-key insert races.
  SELECT j.id INTO locked_job FROM jobs j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN; END IF;

  SELECT * INTO source_row FROM job_source_observations s
   WHERE s.id=p_source_observation_id AND s.job_id=p_job_id FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN; END IF;
  url_key := job_application_posting_key(source_row.source_url,source_row.source_page_verified);
  IF url_key IS NULL THEN RETURN QUERY SELECT 'rejected',NULL::text,NULL::uuid,NULL::bigint,NULL::text; RETURN; END IF;

  SELECT * INTO prior_observation FROM job_application_route_observations o
   WHERE o.job_id=p_job_id AND o.posting_key=url_key AND o.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO current_route FROM job_application_routes r WHERE r.job_id=p_job_id AND r.posting_key=url_key;
    IF prior_observation.request_digest=p_request_digest THEN
      RETURN QUERY SELECT 'idempotent',url_key,current_route.id,current_route.route_version,current_route.destination_status; RETURN;
    END IF;
    IF FOUND THEN
      INSERT INTO job_application_route_cases AS existing_case(route_id,job_id,posting_key,reason_code,evidence)
      VALUES(current_route.id,p_job_id,url_key,'idempotency_payload_conflict',jsonb_build_object('idempotency_key',p_idempotency_key))
      ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO UPDATE
        SET status=CASE WHEN existing_case.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
        reason_code=EXCLUDED.reason_code,evidence=EXCLUDED.evidence,updated_at=now(),resolved_at=NULL,backfill_run_id=NULL;
    END IF;
    RETURN QUERY SELECT 'needs_review',url_key,current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;

  resolved_platform := job_platform_match_host(job_platform_host(p_candidate_destination_url));
  next_status := CASE
    WHEN p_route_kind='closed' THEN 'none'
    WHEN p_trusted_route_evidence AND p_route_kind='board_native' THEN 'verified'
    WHEN p_trusted_route_evidence AND p_route_kind IN ('external','direct_site') AND p_candidate_destination_url IS NOT NULL THEN 'verified'
    ELSE 'unresolved' END;
  IF p_route_kind='direct_site' AND p_trusted_route_evidence AND
     job_application_posting_key(p_candidate_destination_url,source_row.source_page_verified) IS DISTINCT FROM url_key THEN
    RETURN QUERY SELECT 'rejected',url_key,NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;

  SELECT * INTO current_route FROM job_application_routes r
   WHERE r.job_id=p_job_id AND r.posting_key=url_key FOR UPDATE;
  changed := NOT FOUND;
  stale := false;
  weak_unknown_absence := false;
  IF NOT changed THEN
    stale := (p_expected_route_version IS NOT NULL AND p_expected_route_version <> current_route.route_version) OR
      p_observed_at < current_route.observed_at;
    IF current_route.destination_status='review' THEN stale := true; END IF;
    IF current_route.destination_status='verified' AND next_status='unresolved' AND
       (current_route.route_kind,current_route.destination_url,current_route.destination_platform_id)
         IS NOT DISTINCT FROM (p_route_kind,p_candidate_destination_url,resolved_platform) THEN
      -- A hint or weaker recapture cannot revoke an already verified route.
      next_status := 'verified';
    END IF;
    IF current_route.destination_status='verified' AND p_route_kind='unknown' AND p_candidate_destination_url IS NULL THEN
      -- Card captures, absent controls, and inconclusive pages do not contradict
      -- a previously verified route for the same posting.
      next_status := current_route.destination_status;
      weak_unknown_absence := true;
    END IF;
  END IF;

  INSERT INTO job_application_route_observations(job_id,route_id,posting_key,idempotency_key,request_digest,actor_user_id,
      route_kind,candidate_destination_url,destination_platform_id,destination_status,observation_method,evidence_source,
      reason_code,observed_at,expected_route_version,outcome)
  VALUES(p_job_id,CASE WHEN changed THEN NULL ELSE current_route.id END,url_key,p_idempotency_key,p_request_digest,p_actor_user_id,
      p_route_kind,p_candidate_destination_url,resolved_platform,next_status,p_observation_method,p_evidence_source,
      p_reason_code,p_observed_at,p_expected_route_version,
      CASE WHEN stale THEN 'stale' WHEN next_status IN ('unresolved','review') THEN 'needs_review' ELSE 'accepted' END)
  RETURNING id INTO observation_id;

  IF changed THEN
    INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,destination_url,destination_platform_id,
        destination_status,observation_method,evidence_source,observed_at,route_version,last_observation_id)
    VALUES(p_job_id,url_key,source_row.source_url,p_route_kind,p_candidate_destination_url,resolved_platform,next_status,
        p_observation_method,p_evidence_source,p_observed_at,1,observation_id)
    RETURNING id,job_application_routes.route_version,job_application_routes.destination_status INTO next_route_id,next_version,destination_status;
    UPDATE job_application_route_observations SET route_id=next_route_id WHERE id=observation_id;
    IF next_status IN ('unresolved','review') THEN
      INSERT INTO job_application_route_cases AS existing_case(route_id,job_id,posting_key,reason_code,latest_observation_id,evidence)
      VALUES(next_route_id,p_job_id,url_key,COALESCE(p_reason_code,'route_unresolved'),observation_id,jsonb_build_object('evidence_source',p_evidence_source))
      ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO UPDATE
        SET status=CASE WHEN existing_case.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
        reason_code=EXCLUDED.reason_code,latest_observation_id=EXCLUDED.latest_observation_id,
        evidence=EXCLUDED.evidence,updated_at=now(),resolved_at=NULL,backfill_run_id=NULL;
      outcome := 'needs_review';
    ELSE
      outcome := 'accepted';
    END IF;
    RETURN QUERY SELECT outcome,url_key,next_route_id,next_version,destination_status; RETURN;
  END IF;

  IF weak_unknown_absence THEN
    UPDATE job_application_route_observations SET route_id=current_route.id WHERE id=observation_id;
    RETURN QUERY SELECT 'accepted',url_key,current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;

  IF stale THEN
    IF EXISTS(SELECT 1 FROM job_application_route_observations proposal
       WHERE proposal.id=current_route.last_observation_id AND proposal.evidence_source='staff_correction'
         AND proposal.outcome='needs_review') THEN
      -- Automated/extension freshness or conflict observations cannot replace
      -- a staff proposal currently awaiting its exact approve/reject action.
      UPDATE job_application_route_observations SET route_id=current_route.id WHERE id=observation_id;
      RETURN QUERY SELECT 'stale',url_key,current_route.id,current_route.route_version,current_route.destination_status; RETURN;
    END IF;
    INSERT INTO job_application_route_cases AS existing_case(route_id,job_id,posting_key,reason_code,latest_observation_id,evidence)
    VALUES(current_route.id,p_job_id,url_key,COALESCE(p_reason_code,'stale_or_conflicting_observation'),observation_id,
      jsonb_build_object('observed_route_version',current_route.route_version,'expected_route_version',p_expected_route_version))
    ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO UPDATE
      SET status=CASE WHEN existing_case.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
      reason_code=EXCLUDED.reason_code,latest_observation_id=EXCLUDED.latest_observation_id,
      evidence=EXCLUDED.evidence,updated_at=now(),resolved_at=NULL,backfill_run_id=NULL;
    UPDATE job_application_route_observations SET route_id=current_route.id WHERE id=observation_id;
    RETURN QUERY SELECT 'stale',url_key,current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;

  IF (current_route.route_kind,current_route.destination_url,current_route.destination_platform_id,current_route.destination_status)
      IS DISTINCT FROM (p_route_kind,p_candidate_destination_url,resolved_platform,next_status) THEN
    UPDATE job_application_routes r SET destination_status='review',route_version=r.route_version+1,
      last_observation_id=observation_id,updated_at=now(),backfill_run_id=NULL
     WHERE id=current_route.id
     RETURNING r.route_version,r.destination_status INTO next_version,destination_status;
    UPDATE job_application_route_observations SET route_id=current_route.id,outcome='needs_review' WHERE id=observation_id;
    INSERT INTO job_application_route_cases AS existing_case(route_id,job_id,posting_key,reason_code,latest_observation_id,evidence)
    VALUES(current_route.id,p_job_id,url_key,COALESCE(p_reason_code,'conflicting_route_observation'),observation_id,
      jsonb_build_object('previous_version',current_route.route_version,'candidate_version',next_version))
    ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO UPDATE
      SET status=CASE WHEN existing_case.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
      reason_code=EXCLUDED.reason_code,latest_observation_id=EXCLUDED.latest_observation_id,
      evidence=EXCLUDED.evidence,updated_at=now(),resolved_at=NULL,backfill_run_id=NULL;
    RETURN QUERY SELECT 'needs_review',url_key,current_route.id,next_version,destination_status; RETURN;
  END IF;

  -- A same-route recapture updates evidence freshness, not the worker binding version.
  UPDATE job_application_routes r SET observed_at=GREATEST(r.observed_at,p_observed_at),
    last_observation_id=observation_id,updated_at=now()
   WHERE r.id=current_route.id
   RETURNING r.route_version,r.destination_status INTO next_version,destination_status;
  UPDATE job_application_route_observations SET route_id=current_route.id WHERE id=observation_id;
  outcome := CASE WHEN next_status IN ('unresolved','review') THEN 'needs_review' ELSE 'accepted' END;
  RETURN QUERY SELECT outcome,url_key,current_route.id,next_version,destination_status;
END;
$$;

DROP FUNCTION IF EXISTS ensure_job_application_route_case(uuid,uuid);
CREATE FUNCTION ensure_job_application_route_case(p_job_id uuid, p_source_observation_id uuid,
  p_reason_code text DEFAULT NULL,p_evidence jsonb DEFAULT '{}'::jsonb)
RETURNS TABLE(route_id uuid, posting_key text, route_version bigint, destination_status text)
LANGUAGE plpgsql AS $$
DECLARE source_row job_source_observations%ROWTYPE;
DECLARE route_row job_application_routes%ROWTYPE;
BEGIN
  PERFORM 1 FROM jobs j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO source_row FROM job_source_observations s
   WHERE s.id=p_source_observation_id AND s.job_id=p_job_id FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO route_row FROM job_application_routes r
   WHERE r.job_id=p_job_id AND r.posting_key=source_row.posting_key FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,destination_status,
      observation_method,evidence_source,observed_at,route_version)
    VALUES(p_job_id,source_row.posting_key,source_row.source_url,'unknown','unresolved',
      'route_resolution_required','source_observation',now(),1)
    ON CONFLICT(job_id,posting_key) DO NOTHING;
    SELECT * INTO route_row FROM job_application_routes r
     WHERE r.job_id=p_job_id AND r.posting_key=source_row.posting_key FOR UPDATE;
  END IF;
  IF route_row.destination_status IN ('unresolved','review','stale') OR p_reason_code IS NOT NULL THEN
    INSERT INTO job_application_route_cases(route_id,job_id,posting_key,reason_code,evidence)
    VALUES(route_row.id,p_job_id,route_row.posting_key,COALESCE(p_reason_code,
      CASE WHEN route_row.destination_status='review' THEN 'conflicting_route_observation' ELSE 'route_not_verified' END),
      COALESCE(p_evidence,jsonb_build_object('destination_status',route_row.destination_status)))
    ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO NOTHING;
  END IF;
  RETURN QUERY SELECT route_row.id,route_row.posting_key,route_row.route_version,route_row.destination_status;
END;
$$;

CREATE OR REPLACE FUNCTION review_job_application_route_observation(
  p_job_id uuid,p_observation_id uuid,p_actor_user_id uuid,p_expected_route_version bigint,
  p_action text,p_reason text,p_idempotency_key text,p_request_digest text)
RETURNS TABLE(outcome text, route_id uuid, route_version bigint, destination_status text)
LANGUAGE plpgsql AS $$
DECLARE locked_job uuid;
DECLARE observed job_application_route_observations%ROWTYPE;
DECLARE current_route job_application_routes%ROWTYPE;
DECLARE next_version bigint;
DECLARE next_status text;
DECLARE review_id uuid;
BEGIN
  IF p_action NOT IN ('approve','reject') OR p_actor_user_id IS NULL OR
     p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500 OR
     p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 8 AND 200 OR
     p_request_digest !~ '^[a-f0-9]{64}$' THEN
    RETURN QUERY SELECT 'rejected',NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;
  SELECT j.id INTO locked_job FROM jobs j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',NULL::uuid,NULL::bigint,NULL::text; RETURN; END IF;
  SELECT * INTO observed FROM job_application_route_observations o
   WHERE o.id=p_observation_id AND o.job_id=p_job_id FOR UPDATE;
  IF NOT FOUND OR observed.outcome NOT IN ('accepted','needs_review','stale') THEN
    RETURN QUERY SELECT 'rejected',NULL::uuid,NULL::bigint,NULL::text; RETURN;
  END IF;
  SELECT * INTO current_route FROM job_application_routes r
   WHERE r.id=observed.route_id AND r.job_id=p_job_id AND r.posting_key=observed.posting_key FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'rejected',NULL::uuid,NULL::bigint,NULL::text; RETURN; END IF;
  IF EXISTS(SELECT 1 FROM job_application_route_observations o
      WHERE o.job_id=p_job_id AND o.posting_key=current_route.posting_key AND o.idempotency_key=p_idempotency_key) THEN
    SELECT o.id INTO review_id FROM job_application_route_observations o
      WHERE o.job_id=p_job_id AND o.posting_key=current_route.posting_key AND o.idempotency_key=p_idempotency_key;
    IF EXISTS(SELECT 1 FROM job_application_route_observations o WHERE o.id=review_id AND o.request_digest=p_request_digest) THEN
      RETURN QUERY SELECT 'idempotent',current_route.id,current_route.route_version,current_route.destination_status; RETURN;
    END IF;
    RETURN QUERY SELECT 'needs_review',current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  PERFORM 1 FROM job_application_route_cases c
   WHERE c.route_id=current_route.id AND c.latest_observation_id=p_observation_id AND c.status IN ('open','assigned')
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'stale',current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  IF p_expected_route_version IS DISTINCT FROM current_route.route_version THEN
    RETURN QUERY SELECT 'stale',current_route.id,current_route.route_version,current_route.destination_status; RETURN;
  END IF;
  IF p_action='approve' THEN
    IF observed.route_kind NOT IN ('board_native','direct_site','external') OR
       (observed.route_kind='board_native' AND observed.candidate_destination_url IS NOT NULL) OR
       (observed.route_kind IN ('direct_site','external') AND
          (observed.candidate_destination_url IS NULL OR NOT job_application_https_url_is_valid(observed.candidate_destination_url))) OR
       (observed.route_kind='direct_site' AND
          job_application_posting_key(observed.candidate_destination_url,true) IS DISTINCT FROM current_route.posting_key) THEN
      RETURN QUERY SELECT 'rejected',current_route.id,current_route.route_version,current_route.destination_status; RETURN;
    END IF;
    next_status := 'verified';
    UPDATE job_application_routes r SET route_kind=observed.route_kind,destination_url=observed.candidate_destination_url,
      destination_platform_id=observed.destination_platform_id,destination_status=next_status,
      observation_method='staff_review',evidence_source='staff_review',observed_at=now(),
      route_version=r.route_version+1,updated_at=now(),backfill_run_id=NULL
     WHERE r.id=current_route.id RETURNING r.route_version INTO next_version;
    UPDATE job_application_route_cases c SET status='resolved',reason_code='staff_approved_observation',
      latest_observation_id=p_observation_id,updated_at=now(),resolved_at=now(),backfill_run_id=NULL WHERE c.route_id=current_route.id;
  ELSE
    next_status := CASE WHEN observed.evidence_source='staff_correction' THEN 'unresolved' ELSE 'none' END;
    UPDATE job_application_routes r SET
      route_kind=CASE WHEN observed.evidence_source='staff_correction' THEN 'unknown' ELSE 'closed' END,
      destination_url=NULL,destination_platform_id=NULL,
      destination_status=next_status,observation_method='staff_review',evidence_source='staff_review',observed_at=now(),
      route_version=r.route_version+1,updated_at=now(),backfill_run_id=NULL
     WHERE r.id=current_route.id RETURNING r.route_version INTO next_version;
    UPDATE job_application_route_cases c SET status='rejected',reason_code=btrim(p_reason),
      latest_observation_id=p_observation_id,updated_at=now(),resolved_at=now(),backfill_run_id=NULL WHERE c.route_id=current_route.id;
  END IF;
  INSERT INTO job_application_route_observations(job_id,route_id,posting_key,idempotency_key,request_digest,actor_user_id,
      route_kind,candidate_destination_url,destination_platform_id,destination_status,observation_method,evidence_source,
      reason_code,observed_at,expected_route_version,outcome)
  VALUES(p_job_id,current_route.id,current_route.posting_key,p_idempotency_key,p_request_digest,p_actor_user_id,
      CASE WHEN p_action='approve' THEN observed.route_kind
        WHEN observed.evidence_source='staff_correction' THEN 'unknown' ELSE 'closed' END,
      CASE WHEN p_action='approve' THEN observed.candidate_destination_url ELSE NULL END,
      CASE WHEN p_action='approve' THEN observed.destination_platform_id ELSE NULL END,next_status,
      'staff_review','staff_review',btrim(p_reason),now(),p_expected_route_version,'accepted')
  RETURNING id INTO review_id;
  UPDATE job_application_routes SET last_observation_id=review_id,backfill_run_id=NULL WHERE id=current_route.id;
  RETURN QUERY SELECT 'accepted',current_route.id,next_version,next_status;
END;
$$;

-- Resumable bounded backfill calls this once per job. A legacy check is
-- promotable only when its old key exactly matches the source-first identity.
DROP FUNCTION IF EXISTS backfill_job_application_route_for_job(uuid);
CREATE FUNCTION backfill_job_application_route_for_job(p_job_id uuid,p_backfill_run_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE job_row jobs%ROWTYPE;
DECLARE source_url_value text;
DECLARE key_value text;
DECLARE legacy job_easy_apply_checks%ROWTYPE;
DECLARE source_observation uuid;
DECLARE route_value text;
DECLARE route_state text;
DECLARE destination_value text;
DECLARE platform_value text;
DECLARE route_uuid uuid;
DECLARE observation_uuid uuid;
DECLARE digest_value text;
DECLARE idem text;
BEGIN
  SELECT * INTO job_row FROM jobs WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  source_url_value := COALESCE(NULLIF(btrim(job_row.source_url),''),NULLIF(btrim(job_row.apply_url),''));
  IF source_url_value IS NULL THEN RETURN false; END IF;
  key_value := job_application_posting_key(source_url_value,false);
  IF key_value IS NULL THEN RETURN false; END IF;
  SELECT o.source_observation_id INTO source_observation
    FROM record_job_source_observation(p_job_id,source_url_value,job_row.source,false,p_backfill_run_id) o;
  SELECT * INTO legacy FROM job_easy_apply_checks e
   WHERE e.job_id=p_job_id AND e.posting_key=job_easy_apply_posting_key(source_url_value)
   ORDER BY e.checked_at DESC LIMIT 1;
  route_value := 'unknown'; route_state := 'unresolved'; destination_value := NULL; platform_value := NULL;
  IF FOUND THEN
    IF legacy.mode='closed' THEN
      route_value := 'closed'; route_state := 'none';
    ELSIF legacy.mode='native' AND job_row.listing_platform_id IN (SELECT id FROM job_platforms WHERE kind='board') THEN
      route_value := 'board_native'; route_state := 'verified';
    ELSIF legacy.mode='native' AND job_row.listing_platform_id IN (SELECT id FROM job_platforms WHERE kind='ats') THEN
      route_value := 'direct_site'; route_state := 'verified'; destination_value := source_url_value;
      platform_value := job_row.listing_platform_id;
    ELSIF legacy.mode='external' THEN
      route_value := 'external'; route_state := 'unresolved';
    END IF;
  END IF;
  INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,destination_url,destination_platform_id,
      destination_status,observation_method,evidence_source,observed_at,route_version,backfill_run_id)
  VALUES(p_job_id,key_value,source_url_value,route_value,destination_value,platform_value,route_state,
      CASE WHEN legacy.job_id IS NULL THEN 'route_backfill' ELSE 'legacy_check_migration' END,
      CASE WHEN legacy.job_id IS NULL THEN 'source_observation' ELSE 'legacy_easy_apply_check' END,
      COALESCE(legacy.checked_at,now()),1,p_backfill_run_id)
  ON CONFLICT(job_id,posting_key) DO NOTHING
  RETURNING id INTO route_uuid;
  IF route_uuid IS NULL THEN RETURN false; END IF;

  IF legacy.job_id IS NOT NULL THEN
    digest_value := md5(key_value || '|' || legacy.mode || '|' || legacy.checked_at::text) ||
      md5('v2|' || key_value || '|' || legacy.mode || '|' || legacy.checked_at::text);
    idem := 'legacy:' || md5(key_value || '|' || legacy.mode || '|' || legacy.checked_at::text);
    INSERT INTO job_application_route_observations(job_id,route_id,posting_key,idempotency_key,request_digest,
      actor_user_id,route_kind,candidate_destination_url,destination_platform_id,destination_status,
      observation_method,evidence_source,reason_code,observed_at,expected_route_version,outcome,backfill_run_id)
    VALUES(p_job_id,route_uuid,key_value,idem,digest_value,legacy.checked_by_user_id,route_value,destination_value,
      platform_value,route_state,'legacy_check_migration','legacy_easy_apply_check',NULL,legacy.checked_at,0,'accepted',p_backfill_run_id)
    RETURNING id INTO observation_uuid;
    UPDATE job_application_routes SET last_observation_id=observation_uuid WHERE id=route_uuid;
  END IF;
  IF route_state IN ('unresolved','review','stale') THEN
    INSERT INTO job_application_route_cases(route_id,job_id,posting_key,reason_code,evidence,backfill_run_id)
    VALUES(route_uuid,p_job_id,key_value,
      CASE WHEN legacy.job_id IS NULL THEN 'route_not_verified' ELSE 'legacy_external_without_destination' END,
      jsonb_build_object('legacy_mode',legacy.mode),p_backfill_run_id) ON CONFLICT ON CONSTRAINT job_application_route_cases_route_id_key DO NOTHING;
  END IF;
  RETURN true;
END;
$$;

-- Seed source history from canonical stored URLs only; do not promote any
-- existing Easy Apply check during the schema transaction.
COMMIT;
