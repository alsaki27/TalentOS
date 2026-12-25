import { queryOne } from "@/server/db/neon";
import { reviewApplicationFact } from "@/server/services/candidateApplicationFactsService";
import { decideAiApplyAgentSuggestion } from "./aiApplySuggestions";

/** A manager agrees with a flag: the flagged answer is revoked through the normal review path. */
export async function retireFlaggedAnswer(suggestionId: string, userId: string): Promise<boolean> {
  const flag = await queryOne<{ candidateId: string; answerId: string; revision: string }>(
    `SELECT candidate_id AS "candidateId", payload->>'answerId' AS "answerId", payload->>'revision' AS revision
       FROM ai_apply_agent_suggestions WHERE id=$1::uuid AND kind='answer_audit_flag' AND status='proposed'`, [suggestionId]);
  if (!flag || !await reviewApplicationFact(flag.candidateId, flag.answerId, Number(flag.revision), "revoke", userId)) return false;
  await decideAiApplyAgentSuggestion({ suggestionId, status: "accepted", decidedBy: userId });
  return true;
}
