-- Existing 'manager' assignments remain the primary slot, including their audit timestamps.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE candidate_application_team DROP CONSTRAINT IF EXISTS candidate_application_team_assignment_role_check;
ALTER TABLE candidate_application_team ADD CONSTRAINT candidate_application_team_assignment_role_check
  CHECK (assignment_role IN ('manager','secondary_manager','grunter'));
CREATE UNIQUE INDEX IF NOT EXISTS candidate_application_team_one_secondary_manager
  ON candidate_application_team(candidate_id) WHERE assignment_role='secondary_manager';

CREATE OR REPLACE FUNCTION candidate_application_team_eligible(assignment text, staff_role text, variant text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN assignment IN ('manager','secondary_manager') THEN
      coalesce(variant,staff_role) IN ('admin','manager','recruiter','co_manager','application_engineer_manager_reviewer')
      OR (staff_role IN ('application_engineer','reviewer') AND variant IS NOT DISTINCT FROM 'application_engineer_reviewer')
    WHEN assignment='grunter' THEN variant IS NOT DISTINCT FROM 'application_engineer_grunter'
    ELSE false END
$$;

CREATE OR REPLACE FUNCTION replace_candidate_application_team(
  candidate uuid, manager uuid, grunters uuid[], expected text, actor uuid, secondary_manager uuid
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  old_membership text;
  new_membership text;
  staff_ids uuid[] := array_remove(ARRAY[manager,secondary_manager],NULL) || grunters;
  slots text[] := CASE WHEN manager IS NULL THEN '{}'::text[] ELSE ARRAY['manager'] END
    || CASE WHEN secondary_manager IS NULL THEN '{}'::text[] ELSE ARRAY['secondary_manager'] END
    || array_fill('grunter'::text,ARRAY[cardinality(grunters)]);
BEGIN
  PERFORM 1 FROM candidates WHERE id=candidate FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;

  SELECT coalesce(string_agg(assignment_role || ':' || user_id::text, ',' ORDER BY assignment_role,user_id),'')
    INTO old_membership FROM candidate_application_team WHERE candidate_id=candidate;
  IF grunters IS NULL OR cardinality(staff_ids) <> (SELECT count(DISTINCT u) FROM unnest(staff_ids) u)
    THEN RETURN 'invalid_members'; END IF;

  PERFORM user_id FROM profiles WHERE user_id=ANY(staff_ids) ORDER BY user_id FOR SHARE;
  IF cardinality(staff_ids) <> (SELECT count(*) FROM unnest(staff_ids,slots) AS wanted(u,r)
    JOIN profiles p ON p.user_id=wanted.u
    WHERE p.is_active AND candidate_application_team_eligible(wanted.r,p.role::text,p.role_variant))
    THEN RETURN 'invalid_members'; END IF;

  SELECT coalesce(string_agg(r || ':' || u::text, ',' ORDER BY r,u),'') INTO new_membership
    FROM unnest(staff_ids,slots) AS wanted(u,r);
  IF new_membership = old_membership THEN RETURN 'saved'; END IF;
  IF expected IS DISTINCT FROM old_membership THEN RETURN 'conflict'; END IF;

  DELETE FROM candidate_application_team t WHERE t.candidate_id=candidate AND NOT EXISTS (
    SELECT FROM unnest(staff_ids,slots) AS wanted(u,r) WHERE u=t.user_id AND r=t.assignment_role);
  INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role,assigned_by)
    SELECT candidate,u,r,actor FROM unnest(staff_ids,slots) AS wanted(u,r)
    ON CONFLICT (candidate_id,user_id) DO NOTHING;
  INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (actor,'candidate.application_team_updated','candidate',candidate,
      jsonb_build_object('previous',old_membership,'manager',manager,'secondaryManager',secondary_manager,'grunters',grunters));
  RETURN 'saved';
END $$;

-- A client using the original five arguments cannot silently clear a second manager.
CREATE OR REPLACE FUNCTION replace_candidate_application_team(
  candidate uuid, manager uuid, grunters uuid[], expected text, actor uuid
) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM candidates WHERE id=candidate FOR UPDATE;
  IF EXISTS (SELECT FROM candidate_application_team WHERE candidate_id=candidate AND assignment_role='secondary_manager')
    THEN RETURN 'conflict'; END IF;
  RETURN replace_candidate_application_team(candidate,manager,grunters,expected,actor,NULL::uuid);
END $$;
COMMIT;
