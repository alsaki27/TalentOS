-- Optional, metadata only. No image, message, page text, field content or selector.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS ai_apply_visual_rounds(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES ai_apply_visual_grants(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  policy_id uuid NOT NULL REFERENCES ai_apply_visual_policies(id) ON DELETE CASCADE,
  attempt integer NOT NULL CHECK(attempt>0),
  round integer NOT NULL CHECK(round BETWEEN 1 AND 3),
  observation text NOT NULL UNIQUE CHECK(observation ~ '^o[0-9a-f]{32}$'),
  target text NOT NULL CHECK(target ~ '^[0-9a-f]{64}$'),
  generation integer NOT NULL CHECK(generation BETWEEN 0 AND 2147483647),
  portal text NOT NULL CHECK(portal IN ('greenhouse','workday')),
  issue text NOT NULL CHECK(issue IN ('selection_uncommitted','menu_stale','content_delayed','overlay_visible')),
  reserved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at>reserved_at),
  allocated_ms integer NOT NULL CHECK(allocated_ms BETWEEN 1 AND 6000),
  action text CHECK(action IN ('wait','reread','scroll','reopen','dismiss')),
  authorized_at timestamptz,
  decision text CHECK(decision IN ('loading','covered','detached','pending','ready','unknown')),
  outcome text CHECK(outcome IN ('verified','no_progress','uncertain','observed','abstained','timeout','stale','paused','unavailable')),
  duration_ms integer CHECK(duration_ms BETWEEN 0 AND 20000),
  cost_micros integer CHECK(cost_micros=0),
  completed_at timestamptz,
  conflict_at timestamptz,
  CHECK((authorized_at IS NULL)=(action IS NULL)),
  CHECK((completed_at IS NULL)=(outcome IS NULL)),
  UNIQUE(request_id,attempt,round)
);
CREATE INDEX IF NOT EXISTS ai_visual_open ON ai_apply_visual_rounds(request_id,expires_at) WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS ai_visual_counts ON ai_apply_visual_rounds(portal,reserved_at DESC,issue);
CREATE INDEX IF NOT EXISTS ai_visual_by_grant ON ai_apply_visual_rounds(grant_id);
-- Derive uncertainty from the original authorization and outcome. Never
-- change the queue snapshot, even briefly. Also protect a second ticket
-- for the same verified opening and candidate.
CREATE INDEX IF NOT EXISTS ai_visual_unresolved ON ai_apply_visual_rounds(request_id)
  WHERE conflict_at IS NOT NULL OR outcome='uncertain' OR
    (action IN ('reopen','dismiss') AND completed_at IS NULL);

CREATE OR REPLACE FUNCTION ai_visual_uncertain(ticket uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT FROM ai_apply_visual_rounds x JOIN browser_worker_queue_jobs q ON q.id=x.request_id
    JOIN applications a ON a.id=ticket AND q.candidate_id=a.candidate_id
    WHERE (x.conflict_at IS NOT NULL OR x.outcome='uncertain' OR (x.action IN ('reopen','dismiss') AND x.completed_at IS NULL))
      AND (q.application_id=ticket OR q.job_id=a.job_id OR EXISTS(
        SELECT FROM ai_apply_portal_grants g WHERE g.application_id=ticket
          AND (g.opening_key=q.portal_opening_key OR g.destination=q.job_url)))
  )
$$;
DO $$ BEGIN
  IF to_regprocedure('ai_apply_route_identity_issue(uuid,uuid)') IS NULL THEN
    ALTER FUNCTION ai_apply_route_issue(uuid,uuid) RENAME TO ai_apply_route_identity_issue;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION ai_apply_route_issue(p_application uuid,p_request uuid DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN ai_visual_uncertain(p_application) THEN 'staff_handoff_changed'
    -- Revoking recovery alone must not disable ordinary preparation. A changed
    -- or unreviewed form, however, invalidates the current attempt's material
    -- access even if both editable records now agree on a new fingerprint.
    WHEN p_request IS NOT NULL AND EXISTS (
      SELECT FROM browser_worker_queue_jobs q
        JOIN ai_apply_visual_grants v ON v.request_id=q.id AND v.attempt=q.attempt
        JOIN ai_apply_visual_policies p ON p.id=v.policy_id
      WHERE q.id=p_request AND q.application_id=p_application AND q.status='leased'
        AND NOT EXISTS (
          SELECT FROM portal_profiles t
            JOIN portal_playbook_versions b ON b.profile_id=t.id AND b.version=t.active_playbook_version
            JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id
          WHERE t.id=q.portal_profile_id AND t.status='approved' AND t.profile_key=q.portal_profile_key
            AND b.id=p.playbook_id AND b.id=q.portal_playbook_id AND b.version=q.portal_playbook_version
            AND b.status='approved' AND b.approved_by<>b.created_by AND c.status='approved'
            AND c.reviewed_by<>c.submitted_by AND c.origin=t.origin AND c.route_prefix=t.route_prefix
            AND b.step_form_fingerprints=v.step_fingerprints AND c.step_form_fingerprints=v.step_fingerprints
        )
    ) THEN 'staff_handoff_changed'
    ELSE ai_apply_route_identity_issue(p_application,p_request) END
$$;

-- A downgraded application cannot silently replay a held change.
CREATE OR REPLACE FUNCTION protect_visual_retry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('queued','leased','prepared') AND
     (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status) AND ai_visual_uncertain(NEW.application_id) THEN
    RAISE EXCEPTION 'Unresolved visual action requires staff reconciliation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS protect_visual_retry ON browser_worker_queue_jobs;
CREATE TRIGGER protect_visual_retry BEFORE INSERT OR UPDATE OF status ON browser_worker_queue_jobs
  FOR EACH ROW EXECUTE FUNCTION protect_visual_retry();
COMMIT;
