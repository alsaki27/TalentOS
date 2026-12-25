-- The Question Normaliser. It starts in Shadow: results are recorded and staff
-- see nothing. An alias exists only after a person accepts a suggestion, and
-- setting revoked_at undoes it.
CREATE TABLE IF NOT EXISTS ai_apply_question_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alias_key text NOT NULL UNIQUE,
  question text NOT NULL,
  declaration_key text NOT NULL,
  suggestion_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('ai_apply_question_normaliser','AI Apply - Question Normaliser',
  'Recognises a new form question as a standard declaration in other words. Never answers a question and never sees a candidate; a person accepts each wording once.',
  'AI Apply Agents',true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_automation_routes (automation_id,provider,rank,is_enabled,model_override)
SELECT 'ai_apply_question_normaliser',route.provider,route.rank,true,route.model_override
FROM (VALUES ('opencode'::text,1,'glm-5.3-flash'::text),('opencode'::text,2,'qwen3.7-plus'::text))
  AS route(provider,rank,model_override)
ON CONFLICT (automation_id,rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id,display_name,prompt_version,temperature,max_output_tokens,timeout_ms,max_attempts,is_active)
VALUES ('ai_apply_question_normaliser','AI Apply - Question Normaliser','question-normaliser-v1',0,1500,30000,2,true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_apply_agent_settings (automation_id,mode,auto_min_confidence,max_calls_per_hour)
VALUES ('ai_apply_question_normaliser','shadow',NULL,30)
ON CONFLICT (automation_id) DO NOTHING;
