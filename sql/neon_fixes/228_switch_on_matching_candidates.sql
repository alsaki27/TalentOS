-- Run once. Switches matching on for every active, applying candidate and fills
-- in target roles from the approved resume where none are recorded anywhere.
-- A second run fails on the backup table and changes nothing.
-- Undo: restore scheduled_candidate_logging_candidate_rules from the backup.
CREATE TABLE scheduled_candidate_rules_backup_228 AS
  SELECT * FROM scheduled_candidate_logging_candidate_rules;

INSERT INTO scheduled_candidate_logging_candidate_rules (candidate_id, is_enabled)
SELECT c.id, true FROM candidates c
 WHERE c.status = 'active' AND c.pipeline_stage = 'applying'
ON CONFLICT (candidate_id) DO UPDATE SET is_enabled = true, updated_at = NOW()
  WHERE NOT scheduled_candidate_logging_candidate_rules.is_enabled;

WITH labels AS (
  SELECT c.id AS candidate_id, br.created_at,
         COALESCE(NULLIF(btrim(br.target_industry), ''),
           NULLIF(btrim(regexp_replace(regexp_replace(br.name,
             '\m(' || COALESCE(NULLIF(array_to_string(ARRAY(
                 SELECT part FROM regexp_split_to_table(c.name, '[^[:alnum:]]+') AS part WHERE length(part) > 1), '|'), ''), 'resume')
               || '|resume|cv|base|final|approved|updated|copy|pdf|docx|v[0-9]+|[0-9]+)\M', ' ', 'gi'),
             '[^[:alpha:]/&+]+', ' ', 'g')), '')) AS label
    FROM candidates c
    JOIN base_resumes br ON br.candidate_id = c.id AND br.status = 'approved'
   WHERE c.status = 'active' AND c.pipeline_stage = 'applying'
     AND NULLIF(btrim(COALESCE(c.target_roles::text, ''), '{}[]" '), '') IS NULL
     AND NOT EXISTS (SELECT 1 FROM base_resumes other WHERE other.candidate_id = c.id AND other.status = 'approved'
           AND NULLIF(btrim(COALESCE(other.target_roles::text, ''), '{}[]" '), '') IS NOT NULL)
), roles AS (
  SELECT candidate_id, left(string_agg(DISTINCT label, ', '), 300) AS roles
    FROM labels WHERE length(label) > 2 GROUP BY candidate_id
)
UPDATE scheduled_candidate_logging_candidate_rules r
   SET preferences = r.preferences || jsonb_build_object('roles', roles.roles), updated_at = NOW()
  FROM roles
 WHERE r.candidate_id = roles.candidate_id AND btrim(COALESCE(r.preferences->>'roles', '')) = '';

-- Recent jobs go round again so the newly added candidates are matched to them.
UPDATE scheduled_job_ingestion_events e SET processing_status = 'failed', attempts = 0, updated_at = NOW()
  FROM jobs j, scheduled_candidate_logging_config c
 WHERE j.id = e.job_id AND c.id = true AND e.processing_status = 'complete'
   AND j.posted_at::date > (NOW() AT TIME ZONE 'UTC')::date - c.job_freshness_days;
