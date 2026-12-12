-- Per-agent provider protection for durable AI Apply work.
ALTER TABLE ai_apply_agent_settings
  ADD COLUMN IF NOT EXISTS max_calls_per_hour integer;

UPDATE ai_apply_agent_settings
   SET max_calls_per_hour = CASE WHEN automation_id = 'ai_apply_lab_digest' THEN 4 ELSE 60 END
 WHERE max_calls_per_hour IS NULL;

ALTER TABLE ai_apply_agent_settings
  ALTER COLUMN max_calls_per_hour SET DEFAULT 60,
  ALTER COLUMN max_calls_per_hour SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_apply_agent_settings_hourly_cap_check') THEN
    ALTER TABLE ai_apply_agent_settings
      ADD CONSTRAINT ai_apply_agent_settings_hourly_cap_check CHECK (max_calls_per_hour BETWEEN 1 AND 1000);
  END IF;
END $$;
