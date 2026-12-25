import { query } from "@/server/db/neon";
import type { CandidateApplicationFact } from "@/lib/candidateApplicationFacts";

/** Ids of saved answers held back because an open flag says two of them cannot both be true. */
export async function contradictedAnswerIds(candidateId: string, facts: readonly CandidateApplicationFact[]): Promise<Set<string>> {
  if (process.env.AI_APPLY_AGENTS_ENABLED !== "true") return new Set();
  let flags: Array<{ answerId: string; revision: string; againstId: string; againstRevision: string }>;
  try {
    flags = await query(
      `SELECT payload->>'answerId' AS "answerId", payload->>'revision' AS revision,
              payload->>'againstId' AS "againstId", payload->>'againstRevision' AS "againstRevision"
         FROM ai_apply_agent_suggestions
        WHERE candidate_id=$1::uuid AND automation_id='ai_apply_answer_auditor' AND status='proposed'
          AND payload->>'code'='contradicts_answer'`, [candidateId]);
  } catch {
    return new Set();
  }
  // Editing or retiring either answer ends the hold.
  const current = new Set(facts.filter(fact => fact.reviewState === "approved").map(fact => `${fact.id}.${fact.revision}`));
  return new Set(flags.filter(flag => current.has(`${flag.answerId}.${flag.revision}`) &&
    current.has(`${flag.againstId}.${flag.againstRevision}`)).flatMap(flag => [flag.answerId, flag.againstId]));
}
