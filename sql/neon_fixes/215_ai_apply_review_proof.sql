-- A human report attaches to the original prepared request. It is not a
-- browser submission attempt and never authorizes a final browser action.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE ai_apply_manual_packets ADD COLUMN IF NOT EXISTS review_request_id uuid REFERENCES browser_worker_queue_jobs(id);
ALTER TABLE ai_apply_manual_packets ADD COLUMN IF NOT EXISTS review_attempt integer;
ALTER TABLE ai_apply_manual_packets DROP CONSTRAINT IF EXISTS ai_apply_packet_review_check;
ALTER TABLE ai_apply_manual_packets ADD CONSTRAINT ai_apply_packet_review_check CHECK(
  (review_request_id IS NULL AND review_attempt IS NULL) OR
  (review_request_id IS NOT NULL AND review_attempt IS NOT NULL AND review_attempt>0 AND state='proof_pending')
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_packet_review_request ON ai_apply_manual_packets(review_request_id)
  WHERE review_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION guard_review_proof() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM applications WHERE id=NEW.application_id FOR UPDATE;
  IF EXISTS(SELECT FROM ai_apply_manual_packets p WHERE p.application_id=NEW.application_id
    AND p.review_request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Human proof pending. Do not submit again.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_review_proof ON browser_worker_submission_attempts;
CREATE TRIGGER guard_review_proof BEFORE INSERT ON browser_worker_submission_attempts
  FOR EACH ROW EXECUTE FUNCTION guard_review_proof();
COMMIT;
