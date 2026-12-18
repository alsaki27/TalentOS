-- Track each answer matcher proposal independently: one matcher run may offer
-- several answers, and accepting one must not consume the others.
BEGIN;

CREATE TABLE IF NOT EXISTS ai_apply_answer_match_decisions (
  suggestion_id uuid NOT NULL REFERENCES ai_apply_agent_suggestions(id) ON DELETE CASCADE,
  match_index smallint NOT NULL CHECK (match_index BETWEEN 0 AND 19),
  source_type text NOT NULL CHECK (source_type IN ('candidate_fact','global_answer')),
  source_id uuid NOT NULL,
  decided_by uuid NOT NULL REFERENCES profiles(user_id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (suggestion_id, match_index)
);

COMMIT;
