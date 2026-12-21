-- No initial policies, permissions or activations. The durable stops survive
-- the staff panel being disabled. Releasing a stop cannot un-revoke a policy.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS ai_apply_visual_stops(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL, target text NOT NULL,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cleared_by uuid, cleared_at timestamptz,
  CHECK ((cleared_by IS NULL)=(cleared_at IS NULL)),
  CHECK ((scope='all' AND target='global') OR
    (scope IN ('policy','profile') AND target ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') OR
    (scope='portal' AND target IN ('workday','greenhouse')) OR
    (scope='handler' AND target IN ('workday_menu_v1','greenhouse_school_v1')) OR
    (scope='model' AND target='synthetic-v1'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_visual_active_stop ON ai_apply_visual_stops(scope,target)
  WHERE cleared_at IS NULL;
CREATE TABLE IF NOT EXISTS ai_apply_visual_limits(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portal text NOT NULL CHECK(portal IN ('workday','greenhouse')),
  cap integer NOT NULL CHECK(cap BETWEEN 1 AND 59),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(portal,cap)
);

CREATE OR REPLACE FUNCTION visual_stopped(policy uuid, profile uuid, portal text, handler text, model text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT FROM ai_apply_visual_stops s WHERE s.cleared_at IS NULL AND
    ((s.scope,s.target) IN (('all','global'),('policy',policy::text),('profile',profile::text),
      ('portal',portal),('handler',handler),('model',model))))
$$;

-- Serialize with stops and round reservations. Read again after the lock so
-- that a simultaneous approval cannot slip through an active stop.
CREATE OR REPLACE FUNCTION guard_visual_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(211,1);
  IF EXISTS(SELECT FROM portal_playbook_versions b, ai_apply_portal_grants g
    WHERE b.id=NEW.playbook_id AND g.id=NEW.access_id AND
      visual_stopped(NEW.id,b.profile_id,g.adapter,NEW.handler,NEW.model_revision))
    THEN RAISE EXCEPTION 'Visual recovery is stopped for this scope'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_visual_approval ON ai_apply_visual_policies;
CREATE TRIGGER guard_visual_approval BEFORE INSERT ON ai_apply_visual_policies
  FOR EACH ROW EXECUTE FUNCTION guard_visual_approval();
COMMIT;
