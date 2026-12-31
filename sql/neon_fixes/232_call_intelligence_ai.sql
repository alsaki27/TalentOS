-- Call Intelligence text agents. Additive and safe to rerun. Apply after 231.

INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('call_transcript_merge','Calls - Transcript Merge',
  'Reconciles speech recognition hypotheses of a recorded call into one transcript. Sees transcript text only.',
  'Call Intelligence',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'call_transcript_merge',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('call_transcript_merge','Calls - Transcript Merge','call-merge-v1',0,8000,45000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('call_translation','Calls - Translation',
  'Translates Bangla and mixed transcript lines into English. Sees transcript text only.',
  'Call Intelligence',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'call_translation',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('call_translation','Calls - Translation','call-translation-v1',0,8000,45000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('call_minutes','Calls - Minutes and Actions',
  'Writes minutes and action items for a recorded call. Sees the call title and transcript only.',
  'Call Intelligence',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'call_minutes',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('call_minutes','Calls - Minutes and Actions','call-minutes-v1',0,8000,65000,2,true)
ON CONFLICT (automation_id) DO NOTHING;
