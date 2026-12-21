import { isDraftEvidence } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { isDurationQuestion } from "@/lib/ai/ai-apply-agents/experienceDuration";
import {
  APPLICATION_FACT_PROFILE_FIELDS, applicationQuestionKey, normalizeApplicationQuestion,
  type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";

// Preserve a later report from the posting where an AE already tried that
// value. Read only IDs, with the run query, never a second query per ticket.
export const priorAnswerRequestsSql = (run: "q" | "w") => `ARRAY(
    SELECT prior.id FROM browser_worker_queue_jobs prior
    WHERE prior.application_id=${run}.application_id AND prior.candidate_id=${run}.candidate_id
      AND prior.job_id=${run}.job_id AND prior.job_url=${run}.job_url
      AND to_jsonb(prior)->>'queue_lane'='ai_apply' AND prior.status='needs_human'
      AND prior.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
      AND (prior.created_at,prior.id)<(${run}.created_at,${run}.id)
  )`;

export function reusableProfessionalAnswer(question: string, label: string) {
  return !isDurationQuestion(question) && isDraftEvidence(question, label) &&
    !/\b(?:this|our|your company|role|position|employer|company|application|job|posting|references?|resume|résumé)\b/i.test(question + " " + label);
}

const contactKeys = new Set([
  ...Object.values(APPLICATION_FACT_PROFILE_FIELDS).map(applicationQuestionKey),
  "first name", "last name", "location", "city", "state/province", "zip code", "postal code", "country",
]);
const sponsorship = "will you now or in the future require sponsorship?";

export function portableQuestionLabel(question: string) {
  const key = applicationQuestionKey(question);
  return contactKeys.has(key) || key === sponsorship || reusableProfessionalAnswer(question, question);
}

/** A repeated missing label alone does not invalidate a current personal
 * approval. Called only after resolving current revisions and checking the
 * exact menu. Never infer a response from an adjacent question or profile. */
export function priorPersonalAnswerApplies(
  question: string, label: string, fact: CandidateApplicationFact, profile: ApplicationFactProfile,
  hasOptions: boolean, requestIds: ReadonlySet<string>,
): boolean {
  if (fact.jobId !== null || !fact.reviewedAt || !Number.isFinite(Date.parse(fact.reviewedAt)) ||
      !label.trim() || /^(?:n\/?a|not applicable|not available|unknown|decline|prefer not to answer)$/i.test(label.trim())) return false;
  const key = applicationQuestionKey(question);
  if (applicationQuestionKey(fact.question) !== key) return false;
  const profileField = Object.entries(APPLICATION_FACT_PROFILE_FIELDS).find(([, name]) => applicationQuestionKey(name) === key)?.[0] as keyof ApplicationFactProfile | undefined;
  const currentValue = profileField && profile[profileField]?.trim();
  if (currentValue && currentValue !== label) return false;
  if (fact.sourceKind === "profile") return !!profileField && fact.sourceRef === profileField;
  if (fact.sourceKind === "document") {
    if (!fact.sourceRef.startsWith("staff-entry:")) return false;
    const request = fact.sourceRef.match(/:worker-request:([^:]+)$/)?.[1];
    if (request && requestIds.has(request)) return false;
  } else if (fact.sourceKind !== "candidate_attested") return false;
  if (contactKeys.has(key)) return fact.valueKind === "text" || (hasOptions && fact.valueKind === "option");
  if (key === sponsorship) return hasOptions && /^(?:yes|no)$/i.test(label);
  return (hasOptions || fact.valueKind !== "option") &&
    normalizeApplicationQuestion(question) === normalizeApplicationQuestion(fact.question) &&
    reusableProfessionalAnswer(question, label);
}
