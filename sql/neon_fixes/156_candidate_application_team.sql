BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS candidate_application_team (
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  assignment_role text NOT NULL CHECK (assignment_role IN ('manager', 'grunter')),
  assigned_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS candidate_application_team_one_manager
  ON candidate_application_team(candidate_id) WHERE assignment_role = 'manager';
CREATE INDEX IF NOT EXISTS candidate_application_team_user_idx ON candidate_application_team(user_id,candidate_id);
ALTER TABLE candidate_application_team ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION candidate_application_team_eligible(assignment text, staff_role text, variant text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE assignment
    WHEN 'manager' THEN coalesce(variant, staff_role) IN
      ('admin', 'manager', 'recruiter', 'co_manager', 'application_engineer_manager_reviewer')
    WHEN 'grunter' THEN variant IS NOT DISTINCT FROM 'application_engineer_grunter'
    ELSE false END
$$;

-- Serialize replacements per candidate; the caller supplies the membership last shown to staff.
CREATE OR REPLACE FUNCTION replace_candidate_application_team(
  candidate uuid, manager uuid, grunters uuid[], expected text, actor uuid
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  old_membership text;
  new_membership text;
BEGIN
  PERFORM 1 FROM candidates WHERE id=candidate FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;

  SELECT coalesce(string_agg(assignment_role || ':' || user_id::text, ',' ORDER BY assignment_role,user_id),'')
    INTO old_membership FROM candidate_application_team WHERE candidate_id=candidate;
  IF grunters IS NULL OR EXISTS (SELECT 1 FROM unnest(grunters) g WHERE g IS NULL OR g=manager)
      OR cardinality(grunters) <> (SELECT count(DISTINCT g) FROM unnest(grunters) g)
    THEN RETURN 'invalid_members'; END IF;

  PERFORM user_id FROM profiles WHERE user_id=manager OR user_id=ANY(grunters) ORDER BY user_id FOR SHARE;
  IF (manager IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE user_id=manager AND is_active
      AND candidate_application_team_eligible('manager',role::text,role_variant)))
    OR cardinality(grunters) <> (SELECT count(*) FROM profiles WHERE user_id=ANY(grunters) AND is_active
      AND candidate_application_team_eligible('grunter',role::text,role_variant))
    THEN RETURN 'invalid_members'; END IF;

  SELECT coalesce(string_agg(r || ':' || u::text, ',' ORDER BY r,u),'') INTO new_membership
    FROM (SELECT 'manager' AS r,manager AS u WHERE manager IS NOT NULL UNION ALL SELECT 'grunter',unnest(grunters)) wanted;
  IF new_membership = old_membership THEN RETURN 'saved'; END IF;
  IF expected IS DISTINCT FROM old_membership THEN RETURN 'conflict'; END IF;

  DELETE FROM candidate_application_team t WHERE t.candidate_id=candidate AND
    ((t.assignment_role='manager' AND t.user_id IS DISTINCT FROM manager)
      OR (t.assignment_role='grunter' AND NOT (t.user_id=ANY(grunters))));
  INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role,assigned_by)
    SELECT candidate,u,r,actor FROM
      (SELECT 'manager' AS r,manager AS u WHERE manager IS NOT NULL UNION ALL SELECT 'grunter',unnest(grunters)) wanted
    ON CONFLICT (candidate_id,user_id) DO NOTHING;
  INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (actor,'candidate.application_team_updated','candidate',candidate,
      jsonb_build_object('previous',old_membership,'manager',manager,'grunters',grunters));
  RETURN 'saved';
END $$;
COMMIT;
