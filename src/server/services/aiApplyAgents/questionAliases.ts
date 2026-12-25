import { query, queryOne } from "@/server/db/neon";
import { applicationQuestionKey, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { declarationKeys, STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";

/** A wording a person has confirmed means a standard declaration. Setting revoked_at on the row undoes it. */
export interface QuestionAlias { question: string; declarationKey: string }

export async function listQuestionAliases(): Promise<QuestionAlias[]> {
  // The table arrives with sql/neon_fixes/219, which is applied separately.
  if (process.env.AI_APPLY_AGENTS_ENABLED !== "true") return [];
  try {
    return await query<QuestionAlias>(
      `SELECT question,declaration_key AS "declarationKey" FROM ai_apply_question_aliases WHERE revoked_at IS NULL`);
  } catch {
    return [];
  }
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
      .map(fact => ({ ...fact, question: alias.question }));
  });
  return added.length ? [...facts, ...added] : facts;
}

/** An AE or manager confirms one proposed wording. The alias and the decision are written together. */
export async function acceptQuestionAlias(input: { suggestionId: string; viewerId: string; canManage: boolean }): Promise<boolean> {
  const row = await queryOne<{ question: string; declarationKey: string }>(
    `SELECT s.payload->>'question' AS question,s.payload->>'declarationKey' AS "declarationKey"
       FROM ai_apply_agent_suggestions s JOIN applications app ON app.id=s.application_id
      WHERE s.id=$1::uuid AND s.kind='question_alias' AND s.status='proposed'
        AND ($3::boolean OR app.assigned_to_user_id=$2::uuid)`, [input.suggestionId, input.viewerId, input.canManage]);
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
