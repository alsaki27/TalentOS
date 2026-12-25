-- The Answer Auditor. It starts in Shadow: results are recorded, staff see
-- nothing and no answer is withheld.
INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('ai_apply_answer_auditor','AI Apply - Answer Auditor',
  'Checks a candidate''s saved answers for contradictions and unsupported claims. It only flags; a person keeps, edits or retires.',
  'AI Apply Agents',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'ai_apply_answer_auditor',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('ai_apply_answer_auditor','AI Apply - Answer Auditor','answer-auditor-v1',0,2500,45000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_apply_agent_settings (automation_id,mode,auto_min_confidence,max_calls_per_hour)
VALUES ('ai_apply_answer_auditor','shadow',NULL,30)
ON CONFLICT (automation_id) DO NOTHING;
