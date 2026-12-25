-- The Gap Finder. It starts in Shadow: results are recorded and nobody is shown a brief.
INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('ai_apply_gap_finder','AI Apply - Gap Finder',
  'Sorts stops that keep happening into the kind of fix they need. Sees counts and fixed codes only and writes nothing to any ticket.',
  'AI Apply Agents',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'ai_apply_gap_finder',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('ai_apply_gap_finder','AI Apply - Gap Finder','gap-finder-v1',0,300,20000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_apply_agent_settings (automation_id,mode,auto_min_confidence,max_calls_per_hour)
VALUES ('ai_apply_gap_finder','shadow',NULL,30)
ON CONFLICT (automation_id) DO NOTHING;
