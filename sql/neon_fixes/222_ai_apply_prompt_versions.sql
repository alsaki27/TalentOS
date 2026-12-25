-- Which prompt version an AI Apply agent uses, and the one being tried beside it.
-- Empty means the version written in the code, so applying this changes nothing.
ALTER TABLE ai_apply_agent_settings ADD COLUMN IF NOT EXISTS live_prompt_version text;
ALTER TABLE ai_apply_agent_settings ADD COLUMN IF NOT EXISTS challenger_prompt_version text;
ALTER TABLE ai_apply_agent_settings ADD COLUMN IF NOT EXISTS previous_prompt_version text;
ALTER TABLE ai_apply_agent_settings ADD COLUMN IF NOT EXISTS live_prompt_since timestamptz;
