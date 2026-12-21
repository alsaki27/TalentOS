-- Optional. A staff decision belongs only to observed runs with a compatible
-- scope at approval time. No answers, prompts, choices or contact details.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS ai_apply_question_links (
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  source_request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  fact_id uuid NOT NULL,
  fact_revision integer NOT NULL CHECK (fact_revision>0),
  scope_digest text NOT NULL CHECK (scope_digest ~ '^[0-9a-f]{64}$'),
  approved_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (fact_id,fact_revision) REFERENCES candidate_application_facts(id,revision) ON DELETE CASCADE,
  PRIMARY KEY (request_id,fact_id,fact_revision)
);
CREATE INDEX IF NOT EXISTS ai_apply_links_by_decision
  ON ai_apply_question_links(candidate_id,source_request_id,fact_id,fact_revision);
COMMIT;
