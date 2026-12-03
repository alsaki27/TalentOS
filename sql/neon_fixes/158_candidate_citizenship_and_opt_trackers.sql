BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS citizenship_country text CHECK (citizenship_country ~ '^[A-Z]{2}$'),
  ADD COLUMN IF NOT EXISTS is_citizen boolean,
  ADD COLUMN IF NOT EXISTS is_us_green_card_holder boolean CHECK (
    (citizenship_country IS NOT NULL OR (is_citizen IS NULL AND is_us_green_card_holder IS NULL))
    AND (is_us_green_card_holder IS NULL OR citizenship_country = 'US')
  );

COMMENT ON COLUMN candidates.is_citizen IS
  'Manually recorded citizenship of the selected country. NULL means unrecorded. TRUE disables OPT tracking.';

ALTER TABLE candidate_opt_status
  ADD COLUMN IF NOT EXISTS tracker_type text NOT NULL DEFAULT 'us' CHECK (tracker_type IN ('us', 'ca', 'custom')),
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'United States' CHECK (length(btrim(country)) BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS countdown_length integer NOT NULL DEFAULT 90 CHECK (countdown_length > 0),
  ADD COLUMN IF NOT EXISTS countdown_unit text NOT NULL DEFAULT 'days' CHECK (countdown_unit IN ('days', 'years')),
  ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(custom_fields) = 'array'),
  DROP CONSTRAINT IF EXISTS candidate_opt_status_candidate_id_key;

CREATE INDEX IF NOT EXISTS idx_candidate_opt_status_candidate
  ON candidate_opt_status(candidate_id, created_at, id);

COMMIT;
