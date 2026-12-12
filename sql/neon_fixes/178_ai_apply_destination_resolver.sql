-- Shadow-first destination resolver. Existing admin routing/configuration wins on re-runs.
INSERT INTO ai_automations (id, label, description, group_label, is_active)
VALUES ('ai_apply_destination_resolver', 'AI Apply - Destination Resolver',
  'Resolves aggregator posting links to a known employer application destination.', 'AI Apply Agents', true)
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  group_label = EXCLUDED.group_label;

INSERT INTO ai_automation_routes (automation_id, provider, rank, is_enabled, model_override)
SELECT 'ai_apply_destination_resolver', route.provider, route.rank, true, route.model_override
FROM (VALUES ('opencode'::text, 1, 'glm-5.3-flash'::text), ('opencode'::text, 2, 'qwen3.7-plus'::text)) AS route(provider, rank, model_override)
ON CONFLICT (automation_id, rank) DO NOTHING;

INSERT INTO ai_agent_configs
  (automation_id, display_name, prompt_version, temperature, max_output_tokens, timeout_ms, max_attempts, is_active)
VALUES ('ai_apply_destination_resolver', 'AI Apply - Destination Resolver', 'destination-resolver-v1', 0, 300, 12000, 2, true)
ON CONFLICT (automation_id) DO NOTHING;

INSERT INTO ai_apply_agent_settings (automation_id, mode, auto_min_confidence, max_calls_per_hour)
VALUES ('ai_apply_destination_resolver', 'shadow', NULL, 60)
ON CONFLICT (automation_id) DO NOTHING;
