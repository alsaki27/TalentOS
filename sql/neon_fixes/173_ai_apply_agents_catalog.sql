-- AI Apply agents: catalog and shared OpenCode fallback routes.
-- Additive/idempotent; intentionally does not touch published routing states.

INSERT INTO ai_automations (id, label, description, group_label, is_active)
VALUES
  ('ai_apply_posting_screener', 'AI Apply - Posting Screener', 'Screens a pinned posting against approved candidate constraints.', 'AI Apply Agents', true),
  ('ai_apply_answer_matcher', 'AI Apply - Answer Matcher', 'Matches an application question to an approved candidate fact or global answer.', 'AI Apply Agents', true),
  ('ai_apply_answer_drafter', 'AI Apply - Answer Drafter', 'Drafts sourced answers for AE review when no approved answer matches.', 'AI Apply Agents', true),
  ('ai_apply_fact_request_writer', 'AI Apply - Candidate Question Writer', 'Writes concise candidate questions for missing facts.', 'AI Apply Agents', true),
  ('ai_apply_fact_reply_parser', 'AI Apply - Candidate Reply Parser', 'Parses candidate replies into structured fact proposals.', 'AI Apply Agents', true),
  ('ai_apply_blocker_triage', 'AI Apply - Blocker Triage', 'Classifies worker stops and recommends safe next steps.', 'AI Apply Agents', true),
  ('ai_apply_form_navigator', 'AI Apply - Form Navigator', 'Proposes safe navigation actions on unknown form steps.', 'AI Apply Agents', true),
  ('ai_apply_review_checker', 'AI Apply - Pre-Apply Review Checker', 'Checks visible application review data for discrepancies.', 'AI Apply Agents', true),
  ('ai_apply_receipt_matcher', 'AI Apply - Receipt Matcher', 'Matches confirmation evidence to an application for review.', 'AI Apply Agents', true),
  ('ai_apply_lab_digest', 'AI Apply - Lab Digest', 'Summarizes synthetic or aggregated lab queue health for staff.', 'AI Apply Agents', true),
  ('account_recovery_link_selector', 'AI Apply - Recovery Link Selector', 'Selects among pre-filtered account recovery links without seeing tokens.', 'AI Apply Agents', true)
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  group_label = EXCLUDED.group_label;

INSERT INTO ai_automation_routes (automation_id, provider, rank, is_enabled, model_override)
SELECT a.id, r.provider, r.rank, true, r.model_override
FROM ai_automations a
CROSS JOIN (VALUES
  ('opencode'::text, 1, 'glm-5.3-flash'::text),
  ('opencode'::text, 2, 'qwen3.7-plus'::text)
) AS r(provider, rank, model_override)
WHERE a.id IN (
  'ai_apply_posting_screener', 'ai_apply_answer_matcher', 'ai_apply_answer_drafter',
  'ai_apply_fact_request_writer', 'ai_apply_fact_reply_parser', 'ai_apply_blocker_triage',
  'ai_apply_form_navigator', 'ai_apply_review_checker', 'ai_apply_receipt_matcher',
  'ai_apply_lab_digest', 'account_recovery_link_selector'
)
ON CONFLICT (automation_id, rank) DO UPDATE SET
  provider = EXCLUDED.provider,
  is_enabled = EXCLUDED.is_enabled,
  model_override = EXCLUDED.model_override,
  updated_at = now();

INSERT INTO ai_agent_configs
  (automation_id, display_name, prompt_version, temperature, max_output_tokens, timeout_ms, max_attempts, is_active)
VALUES
  ('ai_apply_posting_screener', 'AI Apply - Posting Screener', 'screener-v1', 0, 1200, 30000, 2, true),
  ('ai_apply_answer_matcher', 'AI Apply - Answer Matcher', 'answer-matcher-v1', 0, 1600, 30000, 2, true),
  ('ai_apply_answer_drafter', 'AI Apply - Answer Drafter', 'answer-drafter-v1', 0, 1400, 30000, 2, true),
  ('ai_apply_fact_request_writer', 'AI Apply - Candidate Question Writer', 'fact-request-v1', 0, 1000, 30000, 2, true),
  ('ai_apply_fact_reply_parser', 'AI Apply - Candidate Reply Parser', 'fact-reply-v1', 0, 1200, 30000, 2, true),
  ('ai_apply_blocker_triage', 'AI Apply - Blocker Triage', 'blocker-triage-v1', 0, 1200, 30000, 2, true),
  ('ai_apply_form_navigator', 'AI Apply - Form Navigator', 'form-navigator-v1', 0, 1400, 30000, 2, true),
  ('ai_apply_review_checker', 'AI Apply - Pre-Apply Review Checker', 'review-checker-v1', 0, 1400, 30000, 2, true),
  ('ai_apply_receipt_matcher', 'AI Apply - Receipt Matcher', 'receipt-matcher-v1', 0, 1200, 30000, 2, true),
  ('ai_apply_lab_digest', 'AI Apply - Lab Digest', 'lab-digest-v1', 0, 1200, 30000, 2, true),
  ('account_recovery_link_selector', 'AI Apply - Recovery Link Selector', 'recovery-link-v1', 0, 800, 20000, 2, true)
ON CONFLICT (automation_id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  prompt_version = EXCLUDED.prompt_version,
  temperature = EXCLUDED.temperature,
  max_output_tokens = EXCLUDED.max_output_tokens,
  timeout_ms = EXCLUDED.timeout_ms,
  max_attempts = EXCLUDED.max_attempts,
  is_active = EXCLUDED.is_active;
