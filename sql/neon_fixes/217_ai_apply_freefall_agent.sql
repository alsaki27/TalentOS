-- Freefall's stuck-step agent. Owner edits made after registration are kept.
-- It starts in Suggest: the worker may wait or reopen the same approved form.
-- Set it to Shadow to only record what it would do, or Off to disable it.
INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('ai_apply_freefall','AI Apply - Freefall',
  'Gets a stuck Greenhouse, Lever or Ashby form moving again by waiting or reopening it, and records what worked. Never answers questions, passes a CAPTCHA or submits.',
  'AI Apply Agents',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'ai_apply_freefall',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('ai_apply_freefall','AI Apply - Freefall','freefall-stuck-step-v1',0,300,15000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_apply_agent_settings (automation_id,mode,auto_min_confidence,max_calls_per_hour)
VALUES ('ai_apply_freefall','suggest',NULL,60)
ON CONFLICT (automation_id) DO NOTHING;
