-- Exact-origin portal profiles, approved typed playbooks, and deduplicated
-- discovery cases. This migration is additive and does not enable routing.
CREATE TABLE IF NOT EXISTS portal_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_key text NOT NULL UNIQUE CHECK (profile_key ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  origin text NOT NULL CHECK (
    length(origin) <= 253 AND origin ~ '^https://[a-z0-9.-]+$'
  ),
  route_prefix text NOT NULL CHECK (length(route_prefix) <= 501 AND route_prefix ~ '^/[A-Za-z0-9._~/-]*$' AND route_prefix !~ '//'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','retired')),
  owner_label text NOT NULL DEFAULT 'Portal Operations' CHECK (length(owner_label) BETWEEN 1 AND 120),
  active_playbook_version integer,
  created_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  approved_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, profile_key)
);

CREATE TABLE IF NOT EXISTS portal_playbook_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES portal_profiles(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','retired')),
  behaviors text[] NOT NULL DEFAULT '{}',
  step_form_fingerprints text[] NOT NULL DEFAULT '{}',
  account_policy text NOT NULL DEFAULT 'human_only' CHECK (account_policy='human_only'),
  capture_id uuid,
  change_summary text NOT NULL CHECK (length(change_summary) BETWEEN 1 AND 500),
  created_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  approved_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version),
  UNIQUE (profile_id, id),
  CHECK (cardinality(behaviors) <= 32),
  CHECK (status <> 'approved' OR cardinality(behaviors) BETWEEN 1 AND 32),
  CHECK (cardinality(step_form_fingerprints) <= 20),
  CHECK (status <> 'approved' OR cardinality(step_form_fingerprints) BETWEEN 1 AND 20),
  CHECK (cardinality(step_form_fingerprints)=0 OR array_to_string(step_form_fingerprints,',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$')
);

ALTER TABLE portal_profiles DROP CONSTRAINT IF EXISTS portal_profiles_active_playbook_fk;
ALTER TABLE portal_profiles ADD CONSTRAINT portal_profiles_active_playbook_fk
  FOREIGN KEY (id, active_playbook_version)
  REFERENCES portal_playbook_versions(profile_id, version)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE IF NOT EXISTS portal_discovery_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,160}$'),
  case_type text NOT NULL CHECK (case_type IN ('novel_route','profile_drift')),
  origin text NOT NULL CHECK (length(origin) <= 253 AND origin ~ '^https://[a-z0-9.-]+$'),
  route_prefix text NOT NULL CHECK (length(route_prefix) <= 501 AND route_prefix ~ '^/[A-Za-z0-9._~/-]*$' AND route_prefix !~ '//'),
  profile_id uuid REFERENCES portal_profiles(id) ON DELETE SET NULL,
  profile_key text,
  first_application_id uuid REFERENCES applications(id) ON DELETE SET NULL,
  first_queue_job_id uuid REFERENCES browser_worker_queue_jobs(id) ON DELETE SET NULL,
  observed_route_fingerprint text NOT NULL CHECK (observed_route_fingerprint ~ '^[a-f0-9]{64}$'),
  observed_control_fingerprint text CHECK (observed_control_fingerprint IS NULL OR observed_control_fingerprint ~ '^[a-f0-9]{64}$'),
  observed_form_fingerprint text CHECK (observed_form_fingerprint IS NULL OR observed_form_fingerprint ~ '^[a-f0-9]{64}$'),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','resolved','dismissed')),
  owner_label text NOT NULL DEFAULT 'Portal Operations',
  assigned_to uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  linked_playbook_version integer,
  manual_disposition text CHECK (manual_disposition IS NULL OR manual_disposition IN
    ('known_behavior','unsupported_portal','duplicate_signal','unsafe_route','other')),
  resolution_note text,
  resolved_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  resolved_at timestamptz,
  retry_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (resolution_note IS NULL OR length(resolution_note) <= 500)
);

CREATE TABLE IF NOT EXISTS portal_step_fingerprint_captures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_key text NOT NULL UNIQUE CHECK (capture_key ~ '^[A-Za-z0-9._:-]{8,120}$'),
  source text NOT NULL CHECK (source IN ('synthetic_sandbox','attended_capture')),
  origin text NOT NULL CHECK (length(origin) <= 253 AND origin ~ '^https://[a-z0-9.-]+$'),
  route_prefix text NOT NULL CHECK (length(route_prefix) <= 501 AND route_prefix ~ '^/[A-Za-z0-9._~/-]*$' AND route_prefix !~ '//'),
  worker_version text NOT NULL CHECK (worker_version ~ '^[A-Za-z0-9._:-]{1,80}$'),
  step_form_fingerprints text[] NOT NULL CHECK (cardinality(step_form_fingerprints) BETWEEN 1 AND 20
    AND array_to_string(step_form_fingerprints,',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  submitted_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  review_note text CHECK (review_note IS NULL OR length(review_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE (origin,route_prefix,capture_key),
  UNIQUE (id,origin,route_prefix)
);
ALTER TABLE portal_playbook_versions DROP CONSTRAINT IF EXISTS portal_playbook_capture_fk;
ALTER TABLE portal_playbook_versions ADD CONSTRAINT portal_playbook_capture_fk
  FOREIGN KEY (capture_id) REFERENCES portal_step_fingerprint_captures(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS portal_discovery_case_occurrences (
  id bigserial PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES portal_discovery_cases(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  queue_job_id uuid REFERENCES browser_worker_queue_jobs(id) ON DELETE SET NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, application_id),
  UNIQUE (case_id, queue_job_id)
);
CREATE INDEX IF NOT EXISTS portal_discovery_occurrences_queue_idx
  ON portal_discovery_case_occurrences(queue_job_id) WHERE queue_job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS portal_discovery_occurrences_application_idx
  ON portal_discovery_case_occurrences(application_id) WHERE application_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS portal_discovery_cases_needs_you_idx
  ON portal_discovery_cases(status, created_at DESC) WHERE status IN ('open','assigned');
CREATE INDEX IF NOT EXISTS portal_discovery_cases_origin_idx
  ON portal_discovery_cases(origin, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS portal_profiles_origin_route_idx
  ON portal_profiles(origin, route_prefix);

-- Pin approved profile/version metadata to a queue attempt at claim time so
-- later workflow calls can enforce the same exact selection.
ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS portal_playbook_support boolean NOT NULL DEFAULT false;

ALTER TABLE browser_worker_queue_jobs
  ADD COLUMN IF NOT EXISTS portal_profile_id uuid,
  ADD COLUMN IF NOT EXISTS portal_profile_key text,
  ADD COLUMN IF NOT EXISTS portal_playbook_id uuid,
  ADD COLUMN IF NOT EXISTS portal_playbook_version integer,
  ADD COLUMN IF NOT EXISTS portal_playbook_required boolean NOT NULL DEFAULT false;

ALTER TABLE browser_worker_queue_jobs DROP CONSTRAINT IF EXISTS browser_worker_queue_portal_tuple_check;
ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_portal_tuple_check CHECK (
  (portal_profile_id IS NULL AND portal_profile_key IS NULL AND portal_playbook_id IS NULL AND portal_playbook_version IS NULL AND portal_playbook_required IS FALSE) OR
  (portal_profile_id IS NOT NULL AND portal_profile_key IS NOT NULL AND portal_playbook_id IS NOT NULL AND portal_playbook_version IS NOT NULL AND portal_playbook_required IS TRUE)
);

DO $$ BEGIN
  ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_portal_playbook_fk
    FOREIGN KEY (portal_profile_id, portal_playbook_version)
    REFERENCES portal_playbook_versions(profile_id, version);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_portal_playbook_id_fk
    FOREIGN KEY (portal_profile_id, portal_playbook_id)
    REFERENCES portal_playbook_versions(profile_id, id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_portal_profile_key_fk
    FOREIGN KEY (portal_profile_id, portal_profile_key)
    REFERENCES portal_profiles(id, profile_key);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Permit exactly one managed-playbook tuple pin on an already-leased AI Apply
-- attempt. All other queue snapshots remain immutable, and the pin cannot be
-- cleared or changed on retry/terminal transitions.
CREATE OR REPLACE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mutable_columns text[] := ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at',
    'result','result_hash','completed_at','started_at','pickup_after','parked_resume_pending'];
  first_portal_pin boolean := false;
BEGIN
  first_portal_pin := OLD.portal_profile_id IS NULL AND OLD.portal_profile_key IS NULL AND OLD.portal_playbook_id IS NULL AND
    OLD.portal_playbook_version IS NULL AND OLD.portal_playbook_required IS FALSE AND
    NEW.portal_profile_id IS NOT NULL AND NEW.portal_profile_key IS NOT NULL AND NEW.portal_playbook_id IS NOT NULL AND
    NEW.portal_playbook_version IS NOT NULL AND NEW.portal_playbook_required IS TRUE AND
    OLD.queue_lane='ai_apply' AND NEW.queue_lane=OLD.queue_lane AND OLD.status='leased' AND NEW.status=OLD.status AND
    OLD.lease_token_hash IS NOT NULL AND NEW.lease_token_hash=OLD.lease_token_hash AND
    NEW.lease_expires_at IS NOT DISTINCT FROM OLD.lease_expires_at AND NEW.attempt=OLD.attempt AND
    EXISTS (SELECT 1 FROM portal_profiles p JOIN portal_playbook_versions b
      ON b.profile_id=p.id AND b.version=p.active_playbook_version
      WHERE p.id=NEW.portal_profile_id AND p.profile_key=NEW.portal_profile_key AND p.status='approved'
        AND p.active_playbook_version=NEW.portal_playbook_version AND b.id=NEW.portal_playbook_id AND b.status='approved');
  IF first_portal_pin THEN
    mutable_columns := mutable_columns || ARRAY['portal_profile_id','portal_profile_key','portal_playbook_id',
      'portal_playbook_version','portal_playbook_required'];
  END IF;
  IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
    RAISE EXCEPTION 'Worker queue application snapshots are immutable';
  END IF;
  IF OLD.status NOT IN ('queued','leased','parked') AND NEW IS DISTINCT FROM OLD THEN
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
     NOT (OLD.queue_lane='ai_apply' AND
       ((OLD.status='queued' AND NEW.status='queued') OR (OLD.status='parked' AND NEW.status='queued'))) THEN
    RAISE EXCEPTION 'Only queued AI tickets or resumed parked tickets may be rescheduled';
  END IF;
  IF OLD.status='parked' AND NEW.status NOT IN ('parked','queued','needs_human') THEN
    RAISE EXCEPTION 'A parked ticket requires explicit resume';
  END IF;
  IF OLD.status='parked' AND NEW.status='needs_human' AND
     (NEW.result->>'reason' NOT IN ('parked_gate_expired','parked_gate_exhausted','parked_cancelled','parked_unresolved') OR NEW.completed_at IS NULL) THEN
    RAISE EXCEPTION 'A parked gate needs an explicit terminal reason';
  END IF;
  IF OLD.status='parked' AND NEW.status='queued' AND
     (NOT NEW.parked_resume_pending OR NEW.lease_token_hash IS NOT NULL OR NEW.lease_expires_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Parked resume must invalidate the old lease';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS portal_discovery_case_events (
  id bigserial PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES portal_discovery_cases(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('created','assigned','playbook_linked','disposition_set','retry_requested','resolved','dismissed')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
