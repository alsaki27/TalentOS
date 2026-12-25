import { query } from "@/server/db/neon";
import type { CandidateApplicationFact } from "@/lib/candidateApplicationFacts";

export interface OpenContradiction { answerId: string; revision: string; againstId: string; againstRevision: string }

export async function openContradictions(candidateIds: readonly string[]): Promise<OpenContradiction[]> {
  if (process.env.AI_APPLY_AGENTS_ENABLED !== "true" || !candidateIds.length) return [];
  try {
    return await query<OpenContradiction>(
      `SELECT payload->>'answerId' AS "answerId", payload->>'revision' AS revision,
              payload->>'againstId' AS "againstId", payload->>'againstRevision' AS "againstRevision"
         FROM ai_apply_agent_suggestions
        WHERE candidate_id=ANY($1::uuid[]) AND automation_id='ai_apply_answer_auditor' AND status='proposed'
          AND payload->>'code'='contradicts_answer'`, [candidateIds]);
  } catch {
    return [];
  }
}

/** Ids of saved answers held back because an open flag says two of them cannot both be true. */
export function contradictedAnswerIds(flags: readonly OpenContradiction[], facts: readonly CandidateApplicationFact[]): Set<string> {
  // Editing or retiring either answer ends the hold.
  const current = new Set(facts.filter(fact => fact.reviewState === "approved").map(fact => `${fact.id}.${fact.revision}`));
  return new Set(flags.filter(flag => current.has(`${flag.answerId}.${flag.revision}`) &&
    current.has(`${flag.againstId}.${flag.againstRevision}`)).flatMap(flag => [flag.answerId, flag.againstId]));
}
