BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Bind application-route evidence to a platform posting, rather than a job title,
-- an aggregator's domain, or a canonical job that can contain several postings.
CREATE OR REPLACE FUNCTION job_easy_apply_posting_key(posting_url text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  WITH parsed AS (
    SELECT regexp_match(split_part(btrim(posting_url), '#', 1),
      '^https://([a-z0-9.-]+)(?::443)?(/[^?[:space:]]*)(?:\?([^[:space:]]*))?$', 'i') AS url
    WHERE char_length(posting_url) <= 2048 AND posting_url !~ '[[:cntrl:]]'
  ), classified AS (
    SELECT CASE
      WHEN lower(url[1]) ~ '^([a-z]{2,3}\.)?linkedin\.com$' THEN 'linkedin'
      WHEN lower(url[1]) ~ '^([a-z]{2,3}\.)?indeed\.(com|co\.uk|ca|co\.in|com\.au)$' THEN 'indeed'
      WHEN lower(url[1]) ~ '^([a-z]{2,3}\.)?glassdoor\.(com|co\.uk|ca|co\.in|com\.au)$' THEN 'glassdoor'
      WHEN lower(url[1]) IN ('www.simplyhired.com', 'simplyhired.com') THEN 'simplyhired'
    END AS platform, url[2] AS path, url[3] AS query_string
    FROM parsed
  ), posting AS (
    SELECT platform, CASE
      WHEN platform = 'linkedin' THEN substring(path FROM '^/jobs/view/(?:[^/]+-)?([0-9]{1,20})/?$')
      WHEN platform = 'indeed' AND path IN ('/viewjob', '/viewjob/', '/m/viewjob', '/m/viewjob/') THEN (
        SELECT CASE WHEN count(*) = 1 THEN max(substring(param FROM '^jk=([0-9a-fA-F]{16})$')) END
        FROM unnest(string_to_array(query_string, '&')) AS q(param) WHERE split_part(param, '=', 1) = 'jk'
      )
      WHEN platform = 'glassdoor' AND path ~ '^/job-listing/[^/]+/?$' THEN (
        SELECT CASE WHEN count(*) = 1 THEN max(substring(param FROM '^jl=([0-9]{1,20})$')) END
        FROM unnest(string_to_array(query_string, '&')) AS q(param) WHERE split_part(param, '=', 1) = 'jl'
      )
      WHEN platform = 'simplyhired' THEN substring(path FROM '^/job/([A-Za-z0-9_-]{54})/?$')
    END AS posting_id FROM classified
  )
  SELECT platform || ':' || CASE WHEN platform = 'simplyhired' THEN posting_id ELSE lower(posting_id) END FROM posting;
$$;

CREATE TABLE IF NOT EXISTS job_easy_apply_checks (
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  posting_key text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('native', 'external', 'closed')),
  checked_by_user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, posting_key)
);

ALTER TABLE job_easy_apply_checks
  DROP CONSTRAINT IF EXISTS job_easy_apply_checks_posting_key_check,
  ADD CONSTRAINT job_easy_apply_checks_posting_key_check CHECK (
    posting_key ~ '^(linkedin|indeed|glassdoor):[a-f0-9]{1,20}$'
    OR posting_key ~ '^simplyhired:[A-Za-z0-9_-]{54}$'
  );

ALTER TABLE job_easy_apply_checks ENABLE ROW LEVEL SECURITY;

COMMIT;
