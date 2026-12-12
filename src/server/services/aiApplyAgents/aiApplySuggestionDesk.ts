import { execute, query } from "@/server/db/neon";

export interface AiApplyDeskSuggestion {
  id: string;
  automation_id: string;
  agent_label: string;
  kind: string;
  payload: Record<string, unknown>;
  evidence: Record<string, unknown>;
  created_at: string;
  application_id: string;
  app_number: number | null;
  candidate_id: string;
  candidate_name: string;
  job_title: string;
  company_name: string;
}

export async function listAiApplySuggestionDesk(viewerId: string, canManage: boolean): Promise<AiApplyDeskSuggestion[]> {
  return query<AiApplyDeskSuggestion>(
    `SELECT s.id::text, s.automation_id, a.label AS agent_label, s.kind, s.payload, s.evidence,
            s.created_at::text, s.application_id::text, s.candidate_id::text, c.name AS candidate_name,
            app.app_number, j.title AS job_title, j.company AS company_name
       FROM ai_apply_agent_suggestions s
       JOIN ai_automations a ON a.id=s.automation_id
       JOIN applications app ON app.id=s.application_id
       JOIN candidates c ON c.id=s.candidate_id AND c.id=app.candidate_id
       JOIN jobs j ON j.id=app.job_id
      WHERE s.status='proposed' AND ($2::boolean OR app.assigned_to_user_id=$1::uuid)
      ORDER BY s.created_at DESC, s.id DESC LIMIT 100`, [viewerId, canManage],
  );
}

export async function decideAiApplySuggestionForViewer(input: {
  suggestionId: string;
  viewerId: string;
  canManage: boolean;
  decision: "accepted" | "edited" | "rejected";
  payload?: Record<string, unknown>;
}): Promise<boolean> {
  const result = await execute(
    `UPDATE ai_apply_agent_suggestions s
        SET status=$3,decided_by=$2::uuid,decided_at=now(),
            payload=CASE WHEN $5::jsonb IS NULL THEN s.payload ELSE $5::jsonb END
       FROM applications app
      WHERE s.application_id=app.id AND s.id=$1::uuid AND s.status='proposed'
        AND ($4::boolean OR app.assigned_to_user_id=$2::uuid)`,
    [input.suggestionId, input.viewerId, input.decision, input.canManage,
      input.payload === undefined ? null : JSON.stringify(input.payload)],
  );
  return result.rowCount === 1;
}
