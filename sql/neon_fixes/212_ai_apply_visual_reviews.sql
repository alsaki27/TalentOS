-- Independent, coded staff labels. No page contents or applicant values.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS ai_apply_visual_reviews(
  round_id uuid PRIMARY KEY REFERENCES ai_apply_visual_rounds(id) ON DELETE CASCADE,
  reviewer uuid NOT NULL,
  expected text NOT NULL CHECK(expected IN ('loading','covered','detached','pending','ready','negative','ambiguous')),
  verified boolean NOT NULL,
  critical boolean NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CHECK(NOT (verified AND critical))
);
COMMIT;
