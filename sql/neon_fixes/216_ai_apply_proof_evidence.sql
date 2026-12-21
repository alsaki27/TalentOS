-- Keep proof metadata in the existing staff packet. Never copy the upload or
-- create a browser submission reservation. The staff-controlled stage remains canonical.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE ai_apply_manual_packets
  ADD COLUMN IF NOT EXISTS review_proof_id uuid,
  ADD COLUMN IF NOT EXISTS proof_stamp text,
  ADD COLUMN IF NOT EXISTS proof_verified_by uuid,
  ADD COLUMN IF NOT EXISTS proof_verified_at timestamptz;
ALTER TABLE ai_apply_manual_packets DROP CONSTRAINT IF EXISTS ai_apply_verified_proof_check;
ALTER TABLE ai_apply_manual_packets ADD CONSTRAINT ai_apply_verified_proof_check CHECK(
  num_nonnulls(review_proof_id,proof_stamp,proof_verified_by,proof_verified_at)=0 OR
  (num_nonnulls(review_proof_id,proof_stamp,proof_verified_by,proof_verified_at)=4
   AND proof_stamp ~ '^[a-f0-9]{64}$' AND proof_verified_by<>owner_id
   AND proof_verified_at>=created_at AND review_request_id IS NOT NULL AND state='proof_pending')
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_apply_review_evidence_id ON ai_apply_manual_packets(review_proof_id)
  WHERE review_proof_id IS NOT NULL;

CREATE OR REPLACE FUNCTION keep_review_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.review_request_id IS NOT NULL AND (OLD.review_proof_id IS NOT NULL OR
      (to_jsonb(OLD)-'review_proof_id'-'proof_stamp'-'proof_verified_at'-'proof_verified_by') IS DISTINCT FROM
      (to_jsonb(NEW)-'review_proof_id'-'proof_stamp'-'proof_verified_at'-'proof_verified_by')) THEN
    RAISE EXCEPTION 'Submitted Review and proof history are immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS keep_review_evidence ON ai_apply_manual_packets;
CREATE TRIGGER keep_review_evidence BEFORE UPDATE ON ai_apply_manual_packets
  FOR EACH ROW EXECUTE FUNCTION keep_review_evidence();
COMMIT;
