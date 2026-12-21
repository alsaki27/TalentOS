-- Optional journal for technical stops. The worker never supplies case attributes.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE portal_discovery_case_events DROP CONSTRAINT IF EXISTS portal_discovery_case_events_event_type_check;
ALTER TABLE portal_discovery_case_events ADD CONSTRAINT portal_discovery_case_events_event_type_check
  CHECK(event_type IN ('created','assigned','playbook_linked','disposition_set','retry_requested','resolved','dismissed',
    'visual_stop','visual_conflict','reopened'));
CREATE UNIQUE INDEX IF NOT EXISTS portal_visual_case_round_once
  ON portal_discovery_case_events((details->>'roundId'),event_type)
  WHERE event_type IN ('visual_stop','visual_conflict');

-- Read only pinned server records. A late terminal report can be audited after
-- revocation, but it cannot authorize a new claim, update a job or change facts.
CREATE OR REPLACE FUNCTION record_visual_case(p_round uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  stop record;
  route_hash text;
  case_key text;
  kind text;
  incident portal_discovery_cases%ROWTYPE;
BEGIN
  SELECT x.id,x.request_id,q.application_id,q.portal_profile_id AS profile_id,q.portal_profile_key AS profile_key,
    q.portal_playbook_version AS version,c.origin,c.route_prefix,x.target,x.issue,p.handler,x.generation,
    v.step_fingerprints[x.generation+1] AS step_hash,
    COALESCE(x.conflict_at,x.completed_at) AS happened,
    CASE WHEN x.conflict_at IS NOT NULL THEN 'visual_conflict' ELSE 'visual_stop' END AS event_name
  INTO stop FROM ai_apply_visual_rounds x
    JOIN ai_apply_visual_grants v ON v.id=x.grant_id AND v.request_id=x.request_id AND v.attempt=x.attempt AND v.policy_id=x.policy_id
    JOIN ai_apply_visual_policies p ON p.id=v.policy_id
    JOIN browser_worker_queue_jobs q ON q.id=x.request_id AND q.queue_lane='ai_apply'
      AND q.portal_playbook_required AND q.portal_access_id=p.access_id AND q.portal_playbook_id=p.playbook_id
    JOIN portal_playbook_versions b ON b.id=p.playbook_id AND b.profile_id=q.portal_profile_id AND b.version=q.portal_playbook_version
    JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id AND c.step_form_fingerprints=v.step_fingerprints
    JOIN portal_profiles t ON t.id=b.profile_id AND t.profile_key=q.portal_profile_key
      AND t.origin=c.origin AND t.route_prefix=c.route_prefix
  WHERE x.id=p_round AND x.generation<cardinality(v.step_fingerprints)
    AND (x.conflict_at IS NOT NULL OR x.outcome IN ('no_progress','uncertain'))
    AND q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'portal'=x.portal
  FOR UPDATE OF x;
  IF NOT FOUND OR stop.step_hash IS NULL THEN RETURN NULL; END IF;
  kind:=stop.event_name;
  SELECT e.case_id INTO incident.id FROM portal_discovery_case_events e
    WHERE e.event_type=kind AND e.details->>'roundId'=p_round::text;
  IF FOUND THEN RETURN incident.id; END IF;

  route_hash:=encode(sha256(convert_to(jsonb_build_array('visual_v1',stop.profile_id,stop.origin,
    stop.route_prefix,stop.handler,stop.issue,stop.generation)::text,'UTF8')),'hex');
  case_key:=encode(sha256(convert_to(jsonb_build_array('profile_drift',route_hash,stop.target,stop.step_hash)::text,'UTF8')),'hex');

  INSERT INTO portal_discovery_cases(idempotency_key,case_type,origin,route_prefix,profile_id,profile_key,
    first_application_id,first_queue_job_id,observed_route_fingerprint,observed_control_fingerprint,
    observed_form_fingerprint,evidence)
  VALUES(case_key,'profile_drift',stop.origin,stop.route_prefix,stop.profile_id,stop.profile_key,
    stop.application_id,stop.request_id,route_hash,stop.target,stop.step_hash,
    jsonb_build_object('reasonCode','visual_technical_stop','handler',stop.handler,'issue',stop.issue,'step',stop.generation))
  ON CONFLICT(idempotency_key) DO NOTHING RETURNING * INTO incident;
  IF FOUND THEN
    INSERT INTO portal_discovery_case_events(case_id,event_type,details)
      VALUES(incident.id,'created',incident.evidence);
  ELSE
    SELECT * INTO STRICT incident FROM portal_discovery_cases WHERE idempotency_key=case_key
      AND profile_id=stop.profile_id AND origin=stop.origin AND route_prefix=stop.route_prefix
      AND observed_route_fingerprint=route_hash AND observed_control_fingerprint=stop.target
      AND observed_form_fingerprint=stop.step_hash FOR UPDATE;
    -- Old deliveries and deliberate dismissals must not undo a staff decision.
    IF incident.status='resolved' AND stop.happened>incident.resolved_at THEN
      INSERT INTO portal_discovery_case_events(case_id,event_type,details)
        VALUES(incident.id,'reopened',jsonb_build_object('priorVersion',incident.linked_playbook_version));
      UPDATE portal_discovery_cases SET status='open',assigned_to=NULL,linked_playbook_version=NULL,
        manual_disposition=NULL,resolution_note=NULL,resolved_at=NULL,resolved_by=NULL,updated_at=clock_timestamp()
        WHERE id=incident.id;
    ELSIF incident.status IN ('open','assigned') THEN
      UPDATE portal_discovery_cases SET updated_at=clock_timestamp() WHERE id=incident.id;
    END IF;
  END IF;

  INSERT INTO portal_discovery_case_occurrences AS o(case_id,application_id,queue_job_id,observed_at)
    VALUES(incident.id,stop.application_id,stop.request_id,stop.happened)
    ON CONFLICT(case_id,application_id) DO UPDATE SET queue_job_id=excluded.queue_job_id,observed_at=excluded.observed_at
      WHERE o.observed_at<excluded.observed_at;
  INSERT INTO portal_discovery_case_events(case_id,event_type,details)
    VALUES(incident.id,kind,jsonb_build_object('roundId',p_round,'version',stop.version));
  RETURN incident.id;
END;
$$;
COMMIT;
