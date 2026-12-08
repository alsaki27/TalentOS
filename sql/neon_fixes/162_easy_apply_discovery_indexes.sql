-- Run with psql. Concurrent indexes must be created outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS jobs_easy_apply_recent_created_idx
  ON public.jobs (created_at DESC, id) WHERE is_active IS TRUE;

CREATE INDEX CONCURRENTLY IF NOT EXISTS job_easy_apply_recheck_origin_pause_idx
  ON public.job_easy_apply_rechecks (origin, next_check_at)
  WHERE last_mode = 'unknown' AND last_reason = 'posting_rate_limited' AND lease_id IS NULL;
