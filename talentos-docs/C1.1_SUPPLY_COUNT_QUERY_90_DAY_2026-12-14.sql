-- C1.1 counts-only supply proposal; no app import, env load, hook, URL write or fetch.
-- Scope matches W8's 90-day application INNER JOIN jobs frame at a NEW timestamp.
-- Structural READY/PDF is exact current browserQueueSnapshotSql, NOT dispatch eligibility.
-- URL shape is the server ATS routing syntax only; actual configured origins/pilot/worker are unknown.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, public;
WITH scope AS MATERIALIZED (
  SELECT scoped_application.id AS application_id,
    coalesce(nullif(btrim(scoped_job.apply_url),''),btrim(scoped_job.source_url)) AS effective_url,
    (coalesce(scoped_application.application_stage,scoped_application.ae_stage)='ready_for_application'
      AND scoped_application.applied_at IS NULL AND scoped_application.ae_applied_at IS NULL) AS stage_ready
  FROM public.applications scoped_application
  JOIN public.jobs scoped_job ON scoped_job.id=scoped_application.job_id
  WHERE scoped_application.created_at>=transaction_timestamp()-interval '90 days'
), structural AS MATERIALIZED (
  SELECT s.*,
    CASE WHEN s.stage_ready THEN EXISTS (
      SELECT 1 FROM applications a JOIN candidates c ON c.id = a.candidate_id
  JOIN jobs j ON j.id = a.job_id JOIN application_resume_versions v ON v.id = a.tailored_resume_version_id
  AND v.candidate_id = a.candidate_id
  AND (v.application_id IS NULL OR v.application_id = a.id)
  AND (v.job_id IS NULL OR v.job_id = a.job_id)
  AND (
    EXISTS (SELECT 1 FROM target_jobs t WHERE t.id = v.target_job_id AND t.candidate_id = a.candidate_id AND t.job_id = a.job_id)
    OR (v.target_job_id = a.job_id AND NOT EXISTS (SELECT 1 FROM target_jobs t WHERE t.id = v.target_job_id))
  )
  JOIN LATERAL (
    SELECT archived.* FROM application_resume_exports archived
    WHERE archived.application_id = a.id AND archived.resume_version_id = v.id
      AND archived.status = 'created' AND archived.export_type = 'pdf'
      AND archived.content_sha256 ~ '^[a-f0-9]{64}$' AND archived.file_size_bytes BETWEEN 5 AND 1999999
      AND (NOT EXISTS (
        SELECT 1 FROM application_ai_workflows w WHERE w.id = a.ai_workflow_id
          AND w.config_snapshot->>'pipelineVariant' = 'resume_evidence_v2'
      ) OR (
        v.workflow_id = a.ai_workflow_id
        AND archived.id::text = to_jsonb(v)->'release_receipt'->>'exportId'
        AND archived.content_sha256 = to_jsonb(v)->'release_receipt'->>'pdfHash'
      ))
      AND ((archived.storage_provider = 'sharepoint' AND NULLIF(archived.storage_url, '') IS NOT NULL)
        OR (archived.storage_provider IN ('r2', 'approved_pdf_staging') AND NULLIF(archived.file_path, '') IS NOT NULL)
        OR (archived.resume_version_id=v.id AND archived.application_id=v.application_id
    AND archived.status='created' AND archived.export_type='pdf' AND v.status='approved'
    AND archived.content_sha256 ~ '^[a-f0-9]{64}$' AND archived.file_size_bytes BETWEEN 5 AND 1999999
    AND jsonb_typeof(to_jsonb(v)->'content')='object'
    AND to_jsonb(v)->'release_receipt'->>'exportId'=archived.id::text AND to_jsonb(v)->'release_receipt'->>'pdfHash'=archived.content_sha256
    AND to_jsonb(v)->'release_receipt'->>'contentHash' ~ '^[a-f0-9]{64}$'
    AND to_jsonb(v)->'release_receipt'->>'revision'=(v.id::text || ':' || encode(sha256(convert_to(
    jsonb_build_array(to_jsonb(v)->'content',to_jsonb(v)->'formatting',to_jsonb(v)->'generated_text')::text,'UTF8')), 'hex'))
    AND to_jsonb(v)->'release_receipt'->>'approvedBy' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND to_jsonb(v)->'release_receipt'->>'approvedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,3})?Z$'
    AND EXISTS (
      SELECT 1 FROM applications approved_ticket
      JOIN application_ai_workflows approved_workflow ON approved_workflow.id=approved_ticket.ai_workflow_id
      WHERE approved_ticket.id=archived.application_id AND approved_ticket.tailored_resume_version_id=v.id
        AND v.candidate_id=approved_ticket.candidate_id AND v.job_id=approved_ticket.job_id
        AND v.workflow_id=approved_workflow.id
        AND to_jsonb(approved_workflow)->>'application_id'=approved_ticket.id::text
        AND to_jsonb(approved_workflow)->>'status'='completed'
        AND approved_workflow.config_snapshot->>'pipelineVariant'='resume_evidence_v2'
        AND coalesce(approved_ticket.application_stage,approved_ticket.ae_stage) IN ('ready_for_application','applied')
        AND (approved_ticket.review_status='approved' OR (approved_ticket.review_status='not_required'
          AND to_jsonb(approved_ticket)->>'ae_reviewed_at' IS NOT NULL))
        AND to_jsonb(approved_ticket)->>'source_type' IS DISTINCT FROM 'custom_interview'
    )))
    ORDER BY COALESCE(archived.updated_at, archived.created_at) DESC NULLS LAST, archived.id DESC LIMIT 1
  ) x ON true
      WHERE a.id=s.application_id AND COALESCE(a.application_stage, a.ae_stage) = 'ready_for_application'
  AND a.status IN ('assigned','in_progress','stacked') AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.review_status IN ('approved','not_required')
  AND c.status = 'active' AND c.pipeline_stage = 'applying'
  AND j.is_active = true AND v.status = 'approved'
  AND octet_length(BTRIM(j.company)) BETWEEN 1 AND 160 AND j.company !~ '[[:cntrl:]]'
    ) ELSE false END AS structural_ready_pdf
  FROM scope s
), hosts AS (
  SELECT s.*,
    lower(substring(effective_url FROM '(?i)^https?://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::[0-9]{1,5})?(?:[/?#]|$)')) AS host
  FROM structural s
), classified AS (
  SELECT h.*, CASE
    WHEN nullif(effective_url,'') IS NULL THEN 'no_url'
    WHEN host IS NULL THEN 'malformed_or_non_http_url'
    WHEN host='linkedin.com' OR host LIKE '%.linkedin.com' THEN 'linkedin_excluded'
    WHEN host='indeed.com' OR host LIKE '%.indeed.com' THEN 'indeed_excluded'
    WHEN host IN ('boards.greenhouse.io','job-boards.greenhouse.io','boards.eu.greenhouse.io') THEN 'greenhouse'
    WHEN host IN ('jobs.lever.co','jobs.eu.lever.co') THEN 'lever'
    WHEN host='jobs.ashbyhq.com' THEN 'ashby'
    WHEN host ~ '^(?:[a-z0-9-]+[.])+(?:myworkdayjobs|myworkdaysite)[.]com$' THEN 'workday'
    WHEN host='www.paycomonline.net' THEN 'paycom'
    WHEN host='recruiting.paylocity.com' THEN 'paylocity'
    WHEN host ~ '(^|[.])(hiringcafe[.]com|hiring[.]cafe|jobleads[.]com)$' THEN 'aggregator'
    ELSE 'other'
  END AS family FROM hosts h
), shaped AS (
  SELECT c.*, CASE WHEN family IN ('greenhouse','lever','ashby','workday','paycom','paylocity')
    THEN 'https://'||host END AS family_origin FROM classified c
), checked AS (
  SELECT s.*, coalesce(
    family_origin IS NOT NULL
    AND left(effective_url,length(family_origin)+1)=family_origin||'/'
    AND octet_length(effective_url) BETWEEN 1 AND 2048
    AND effective_url !~ '[[:space:][:cntrl:]#]' AND strpos(effective_url,chr(92))=0
    AND split_part(substr(effective_url,length(family_origin)+2),'?',1)<>'',false) AS ats_server_url_shape
  FROM shaped s
), grouped AS (
  SELECT family,count(*) AS tickets,
    count(*) FILTER(WHERE stage_ready) AS stage_ready,
    count(*) FILTER(WHERE structural_ready_pdf) AS structural_ready_pdf,
    count(*) FILTER(WHERE structural_ready_pdf AND ats_server_url_shape) AS structural_ready_with_ats_server_url_shape
  FROM checked GROUP BY family
), families(family) AS (VALUES
  ('no_url'),('malformed_or_non_http_url'),('linkedin_excluded'),('indeed_excluded'),
  ('greenhouse'),('lever'),('ashby'),('workday'),('paycom'),('paylocity'),('aggregator'),('other')
), family_counts AS (
  SELECT f.family,coalesce(g.tickets,0) AS tickets,coalesce(g.stage_ready,0) AS stage_ready,
    coalesce(g.structural_ready_pdf,0) AS structural_ready_pdf,
    coalesce(g.structural_ready_with_ats_server_url_shape,0) AS structural_ready_with_ats_server_url_shape
  FROM families f LEFT JOIN grouped g USING(family)
), totals AS (
  SELECT count(*) AS joined_tickets FROM scope
), database_gates AS (
  SELECT coalesce(bool_or(enabled) FILTER(WHERE key='ats_preparation'),false) AS ats_db_enabled,
    coalesce(bool_or(enabled) FILTER(WHERE key='ai_apply_pause_all'),false) AS pause_all_db_enabled
  FROM public.automation_controls
)
SELECT transaction_timestamp() AS inspected_at,
  transaction_timestamp()-interval '90 days' AS window_started_at,
  t.joined_tickets,sum(f.tickets) OVER() AS classified_tickets,
  t.joined_tickets-sum(f.tickets) OVER() AS reconciliation_delta,
  f.family,f.tickets,f.stage_ready,f.structural_ready_pdf,f.structural_ready_with_ats_server_url_shape,
  d.ats_db_enabled,d.pause_all_db_enabled,
  'not_evaluated: environment rollout/origins, worker/profile/hour/capacity, prior activity and pilot choice' AS configured_dispatch_eligibility
FROM family_counts f CROSS JOIN totals t CROSS JOIN database_gates d
ORDER BY f.tickets DESC,f.family;
ROLLBACK;
