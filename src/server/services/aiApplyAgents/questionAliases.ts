import { createHash } from "node:crypto";
import { query, queryOne } from "@/server/db/neon";
import { applicationQuestionKey, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { declarationKeys, STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";

/** A wording a person has confirmed means a standard declaration. Setting revoked_at on the row undoes it. */
export interface QuestionAlias { question: string; declarationKey: string; confirmedAt?: string }

export async function listQuestionAliases(): Promise<QuestionAlias[]> {
  // The table arrives with sql/neon_fixes/219, which is applied separately.
  if (process.env.AI_APPLY_AGENTS_ENABLED !== "true") return [];
  try {
    return await query<QuestionAlias>(
      `SELECT question,declaration_key AS "declarationKey",to_jsonb(created_at)#>>'{}' AS "confirmedAt" FROM ai_apply_question_aliases WHERE revoked_at IS NULL`);
  } catch {
    return [];
  }
}

// The resolver keeps one row per id, and the worker's form reader and matcher
// both refuse two questions with one id. So the copy gets its own steady id,
// which changes with the fact's revision, like the preparation evidence ids.
function aliasFactId(fact: CandidateApplicationFact, wording: string): string {
  const hex = createHash("sha256").update(JSON.stringify(["talentos.question-alias.v1", fact.id, fact.revision, wording])).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

/** Lets a candidate's own approved declaration answer the confirmed wordings, by plain lookup. */
export function withQuestionAliases(facts: CandidateApplicationFact[], aliases: readonly QuestionAlias[]): CandidateApplicationFact[] {
  const known = new Set(facts.filter(fact => fact.reviewState !== "revoked").map(fact => applicationQuestionKey(fact.question)));
  const added = aliases.flatMap(alias => {
    const declaration = STANDARD_DECLARATIONS.find(item => item.key === alias.declarationKey);
    // The candidate's own answer to this exact wording always wins.
    if (!declaration || known.has(applicationQuestionKey(alias.question))) return [];
    const keys = declarationKeys(declaration);
    return facts.filter(fact => fact.reviewState === "approved" && keys.has(applicationQuestionKey(fact.question)))
      .map(fact => ({ ...fact, id: aliasFactId(fact, applicationQuestionKey(alias.question)), question: alias.question,
        // A report made before the wording was confirmed is settled by the confirmation. A later one asks staff again.
        reviewedAt: fact.reviewedAt && alias.confirmedAt && Date.parse(alias.confirmedAt) > Date.parse(fact.reviewedAt)
          ? alias.confirmedAt : fact.reviewedAt }));
  });
  return added.length ? [...facts, ...added] : facts;
}

/** A manager or admin confirms one proposed wording, because it applies to every candidate. The alias and the decision are written together. */
export async function acceptQuestionAlias(input: { suggestionId: string; viewerId: string; canManage: boolean }): Promise<boolean> {
  if (!input.canManage) return false;
  const row = await queryOne<{ question: string; declarationKey: string }>(
    `SELECT s.payload->>'question' AS question,s.payload->>'declarationKey' AS "declarationKey"
       FROM ai_apply_agent_suggestions s
      WHERE s.id=$1::uuid AND s.kind='question_alias' AND s.status='proposed'`, [input.suggestionId]);
  if (!row || !STANDARD_DECLARATIONS.some(item => item.key === row.declarationKey)) return false;
  const saved = await queryOne<{ id: string }>(
    `WITH accepted AS (
       UPDATE ai_apply_agent_suggestions s SET status='accepted',decided_by=$2::uuid,decided_at=now()
        WHERE s.id=$1::uuid AND s.status='proposed' RETURNING s.id
     )
     INSERT INTO ai_apply_question_aliases(alias_key,question,declaration_key,suggestion_id,created_by)
     SELECT $3,$4,$5,accepted.id,$2::uuid FROM accepted
     ON CONFLICT (alias_key) DO UPDATE SET question=EXCLUDED.question,declaration_key=EXCLUDED.declaration_key,
       suggestion_id=EXCLUDED.suggestion_id,created_by=EXCLUDED.created_by,created_at=now(),revoked_at=NULL
     RETURNING id`, [input.suggestionId, input.viewerId, applicationQuestionKey(row.question), row.question, row.declarationKey]);
  return Boolean(saved);
}
