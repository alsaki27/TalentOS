BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.job_easy_apply_checks
  ADD COLUMN IF NOT EXISTS original_age_upper_bound_minutes integer;

ALTER TABLE public.job_easy_apply_checks
  DROP CONSTRAINT IF EXISTS job_easy_apply_checks_original_age_check,
  ADD CONSTRAINT job_easy_apply_checks_original_age_check CHECK (
    original_age_upper_bound_minutes IS NULL
    OR (mode = 'native' AND posting_key LIKE 'linkedin:%'
        AND original_age_upper_bound_minutes BETWEEN 1 AND 20159)
  );

COMMIT;
