-- Bound reply-parser input to an AE-approved question request and a real outbound Gmail thread.
CREATE TABLE IF NOT EXISTS ai_apply_candidate_question_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  gmail_thread_id text NOT NULL CHECK (length(gmail_thread_id) BETWEEN 1 AND 300),
  question_index integer NOT NULL CHECK (question_index BETWEEN 0 AND 49),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (candidate_id, application_id, request_id, gmail_thread_id, question_index)
);

CREATE INDEX IF NOT EXISTS ai_apply_candidate_question_threads_active_idx
  ON ai_apply_candidate_question_threads (candidate_id, gmail_thread_id)
  WHERE active = true;

CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_question_request_once_idx
  ON ai_apply_ticket_events (request_id, (payload->>'questionIndex'))
  WHERE event_type = 'candidate_question_requested' AND request_id IS NOT NULL;
