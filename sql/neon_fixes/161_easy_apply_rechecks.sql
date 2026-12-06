BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.job_easy_apply_rechecks (
  job_id uuid PRIMARY KEY REFERENCES public.jobs(id) ON DELETE CASCADE,
  posting_key text NOT NULL,
  origin text NOT NULL,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 15),
  lease_id uuid,
  lease_key_id uuid,
  lease_started_at timestamptz,
  lease_expires_at timestamptz,
  last_mode text CHECK (last_mode IN ('native', 'external', 'closed', 'unknown')),
  last_reason text,
  last_checked_at timestamptz,
  last_checked_by_key_id uuid
);

CREATE INDEX IF NOT EXISTS job_easy_apply_rechecks_ready_idx
  ON public.job_easy_apply_rechecks (origin, next_check_at, job_id);

CREATE TABLE IF NOT EXISTS public.job_easy_apply_recheck_scan (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  after_job_id uuid,
  next_scan_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.job_easy_apply_recheck_scan (singleton)
VALUES (true) ON CONFLICT DO NOTHING;

ALTER TABLE public.job_easy_apply_rechecks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_easy_apply_recheck_scan ENABLE ROW LEVEL SECURITY;

COMMIT;
