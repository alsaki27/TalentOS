-- Additional fields are null for the six existing adapter families. No approval
-- is copied forward from inspections or previous public discovery runs.
ALTER TABLE ai_apply_portal_grants
  ADD COLUMN IF NOT EXISTS generic_playbook_id uuid,
  ADD COLUMN IF NOT EXISTS generic_playbook_version integer,
  ADD COLUMN IF NOT EXISTS generic_steps text[],
  ADD COLUMN IF NOT EXISTS generic_employer_name text;
ALTER TABLE ai_apply_portal_grants
  DROP CONSTRAINT IF EXISTS ai_apply_portal_grants_adapter_check,
  ADD CONSTRAINT ai_apply_portal_grants_adapter_check CHECK (
    (adapter IN ('greenhouse','lever','ashby','workday','paycom','paylocity')
      AND num_nonnulls(generic_playbook_id,generic_playbook_version,generic_steps,generic_employer_name)=0)
    OR (adapter='generic' AND num_nonnulls(generic_playbook_id,generic_playbook_version,generic_steps,generic_employer_name)=4
      AND generic_playbook_version>0 AND length(btrim(generic_employer_name)) BETWEEN 1 AND 160
      AND cardinality(generic_steps) BETWEEN 1 AND 20 AND array_position(generic_steps,NULL) IS NULL
      AND array_to_string(generic_steps,',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$'
      AND NOT account_consent AND operations <@ ARRAY['request','claim','navigate','prepare','facts','resume','upload']::text[]
      AND operations @> ARRAY['facts','resume','upload']::text[]));

-- An approved site is insufficient. The actual active playbook, independent
-- review, evidence capture, employer and ordered form shapes must still match.
CREATE OR REPLACE FUNCTION ai_apply_generic_permitted(grant_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT FROM ai_apply_portal_grants g
    JOIN jobs j ON j.id=g.job_id AND j.is_active AND j.company=g.generic_employer_name
    JOIN job_application_routes r ON r.id=g.route_id AND r.route_version=g.route_version
      AND r.job_id=j.id AND r.destination_url=g.destination AND r.destination_status='verified'
      AND r.source_url=coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),''))
    JOIN portal_playbook_versions b ON b.id=g.generic_playbook_id AND b.version=g.generic_playbook_version
      AND b.status='approved' AND b.behaviors=ARRAY['generic_form_apply_v1']::text[]
      AND b.account_policy='human_only' AND b.step_form_fingerprints=g.generic_steps AND b.approved_at IS NOT NULL
      AND b.created_by<>b.approved_by
    JOIN profiles reviewer ON reviewer.user_id=b.approved_by AND reviewer.is_active
    JOIN portal_profiles p ON p.id=b.profile_id AND p.status='approved' AND p.active_playbook_version=b.version
    JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id AND c.origin=p.origin AND c.route_prefix=p.route_prefix
      AND c.step_form_fingerprints=g.generic_steps AND c.status='approved' AND c.submitted_by<>c.reviewed_by
      AND c.reviewed_at IS NOT NULL
    JOIN profiles verifier ON verifier.user_id=c.reviewed_by AND verifier.is_active
    WHERE g.id=grant_id AND g.adapter='generic' AND g.tenant ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
      AND g.requisition ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
      AND (p.route_prefix='/'||g.tenant OR starts_with(p.route_prefix,'/'||g.tenant||'/'))
      AND (g.destination=p.origin||p.route_prefix OR starts_with(g.destination,p.origin||p.route_prefix||'/'))
      AND g.destination ~ '^https://[a-z0-9.-]+/[a-zA-Z0-9._/-]+$'
      AND g.requisition=ANY(string_to_array(substr(g.destination,length(p.origin)+length(g.tenant)+3),'/'))
      AND NOT EXISTS (SELECT FROM portal_profiles other WHERE other.origin=p.origin AND other.id<>p.id
        AND length(other.route_prefix)>=length(p.route_prefix)
        AND (g.destination=p.origin||other.route_prefix OR starts_with(g.destination,p.origin||other.route_prefix||'/')))
  )
$$;
