-- AI Apply run telemetry and human-review proposals. No source text or secrets
-- are stored here; callers must supply a redacted, bounded summary.

CREATE TABLE IF NOT EXISTS ai_apply_agent_settings (
  automation_id text PRIMARY KEY REFERENCES ai_automations(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'shadow' CHECK (mode IN ('off','shadow','suggest','auto')),
  auto_min_confidence numeric CHECK (auto_min_confidence IS NULL OR (auto_min_confidence >= 0 AND auto_min_confidence <= 1)),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_apply_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id text NOT NULL REFERENCES ai_automations(id) ON DELETE CASCADE,
  application_id uuid,
  candidate_id uuid,
  mode text NOT NULL CHECK (mode IN ('off','shadow','suggest','auto')),
  prompt_version text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ok','parse_error','guard_rejected','route_error','skipped')),
  confidence numeric CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider text,
  model text,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_apply_agent_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_apply_agent_runs(id) ON DELETE CASCADE,
  automation_id text NOT NULL REFERENCES ai_automations(id) ON DELETE CASCADE,
  application_id uuid,
  candidate_id uuid,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','edited','rejected','expired','auto_applied')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_apply_agent_runs_agent_time_idx
  ON ai_apply_agent_runs (automation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_apply_agent_runs_application_time_idx
  ON ai_apply_agent_runs (application_id, created_at DESC)
  WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_apply_agent_suggestions_pending_idx
  ON ai_apply_agent_suggestions (status, created_at DESC)
  WHERE status = 'proposed';
CREATE INDEX IF NOT EXISTS ai_apply_agent_suggestions_candidate_idx
  ON ai_apply_agent_suggestions (candidate_id, created_at DESC)
  WHERE candidate_id IS NOT NULL;

INSERT INTO ai_apply_agent_settings (automation_id, mode, auto_min_confidence)
SELECT id, 'shadow', CASE id
  WHEN 'ai_apply_posting_screener' THEN 0.90
  WHEN 'ai_apply_answer_matcher' THEN 0.92
  WHEN 'ai_apply_fact_reply_parser' THEN 0.95
  WHEN 'ai_apply_blocker_triage' THEN 0.90
  WHEN 'ai_apply_receipt_matcher' THEN 0.95
  WHEN 'account_recovery_link_selector' THEN 0.90
  ELSE NULL
END
FROM ai_automations
WHERE group_label = 'AI Apply Agents'
ON CONFLICT (automation_id) DO NOTHING;
