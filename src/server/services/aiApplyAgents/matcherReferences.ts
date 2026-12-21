import {
  APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionKey, resolveApplicationFacts,
  type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion, STAFF_REVIEW_PREFIX } from "@/lib/globalApplicationAnswers";
import { parseExperience } from "@/lib/ai/ai-apply-agents/experienceDuration";
import type { GlobalApplicationAnswer } from "../candidateApplicationFactsService";

// Ranking only. Never use the relaxed labels as an approval key or to change an
// answer. Exact matching, employer/scope checks and AE review still apply.
function displayLabel(question: string) {
  return applicationQuestionKey(question.trim().replace(/(?:\(\s*(?:required|optional)\s*\)|\*)$/i, "")
    .trimEnd().replace(/[?:]$/, ""));
}

const common = new Set(("about are been can could did does for from have how more please required optional " +
  "that the this what when where which will with would you your").split(" "));

function topics(question: string) {
  return new Set((displayLabel(question).match(/[\p{L}\p{N}+#]{3,}/gu) ?? []).filter(word => !common.has(word)));
}

function matcherReferences<T extends { question: string }>(
  rows: readonly T[], questions: readonly string[],
): T[] {
  const limit = 200;
  if (rows.length <= limit) return rows.slice();
  const keys = new Set(questions.map(applicationQuestionKey));
  const labels = new Set(questions.map(displayLabel));
  const scopes = new Set(questions.map(q => parseExperience(q)?.scope).filter(Boolean));
  const queries = questions.map(topics);
  const exact: T[] = [], related: T[] = [], rest: T[] = [];
  const similar: { row: T; overlap: number }[] = [];
  for (const row of rows) {
    if (keys.has(applicationQuestionKey(row.question))) exact.push(row);
    else if (labels.has(displayLabel(row.question)) || (scopes.size && scopes.has(parseExperience(row.question)?.scope))) {
      related.push(row);
    } else {
      const words = [...topics(row.question)];
      const overlap = Math.max(0, ...queries.map(query => words.filter(word => query.has(word)).length));
      if (overlap >= 2) similar.push({ row, overlap });
      else rest.push(row);
    }
  }
  similar.sort((a, b) => b.overlap - a.overlap);
  return [...exact, ...related, ...similar.map(item => item.row), ...rest].slice(0, limit);
}

const credentials = /password|passcode|one.?time code|verification code|secret|credential/i;

// Resolve the entire bank before applying the model's budget. A newer draft,
// refusal or contradictory answer outside the first 200 must still veto reuse.
export function approvedMatcherReferences(
  candidateId: string, jobId: string, profile: ApplicationFactProfile,
  facts: readonly CandidateApplicationFact[], globals: readonly GlobalApplicationAnswer[], questions: readonly string[],
) {
  const personal = facts.filter(fact => fact.candidateId === candidateId && fact.section !== APPLICATION_PROFILE_NOTES_SECTION);
  const localKeys = new Set(personal.map(fact => applicationQuestionKey(fact.question)));
  const resolved = resolveApplicationFacts(personal, candidateId, jobId, profile);
  const proofs = new Map(Object.values(resolved.evidence).map(ref => [ref.factId, ref.revision]));
  const unusable = new Set(resolved.blocked.map(f => parseExperience(f.question)?.scope));
  const seen = new Set<string>();
  for (const q of Object.keys(resolved.answers)) {
    const scope = parseExperience(q)?.scope;
    if (!scope) continue;
    if (seen.has(scope)) unusable.add(scope);
    seen.add(scope);
  }
  const approved = personal.filter(fact => {
    const scope = parseExperience(fact.question)?.scope;
    return proofs.get(fact.id) === fact.revision && (!scope || !unusable.has(scope)) &&
      (!fact.jobId || fact.jobId === jobId) && !credentials.test(fact.question);
  });
  const shared = globals.filter(answer => answer.state === "active" && answer.value !== null &&
    !answer.sourceRef?.startsWith(STAFF_REVIEW_PREFIX) && isGlobalApplicationAnswerQuestion(answer.question) &&
    !localKeys.has(applicationQuestionKey(answer.question)) && !credentials.test(answer.question));
  return { approvedFacts: matcherReferences(approved, questions), activeGlobals: matcherReferences(shared, questions) };
}
