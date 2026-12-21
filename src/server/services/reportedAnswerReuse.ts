import { isDraftEvidence } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { isDurationQuestion } from "@/lib/ai/ai-apply-agents/experienceDuration";
import {
  APPLICATION_FACT_PROFILE_FIELDS, applicationQuestionAliases, applicationQuestionKey, isApplicationFactUuid,
  normalizeApplicationQuestion, sameApplicationPhone,
  type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { query } from "@/server/db/neon";

// Resolve the exact approved recording once per desk/profile read. A citation
// string alone is insufficient. Never return raw recording values to callers.
const recordedContacts = new Set(["first name", "last name", "phone number"]);
export async function verifiedContactRecordings(
  facts: readonly CandidateApplicationFact[], questions: readonly unknown[],
): Promise<ReadonlySet<string>> {
  const requested = new Set(questions.flatMap(question => {
    const key = typeof question === "string" ? applicationQuestionKey(question) : "";
    return recordedContacts.has(key) ? [key] : [];
  }));
  if (!requested.size) return new Set();
  const ids = facts.flatMap(fact => {
    if (fact.sourceKind !== "document" || !fact.sourceRef.startsWith("submission-record:") ||
        fact.jobId !== null || fact.reviewState !== "approved" || fact.disposition !== "known" ||
        fact.valueKind !== "text" || !requested.has(applicationQuestionKey(fact.question))) return [];
    const id = fact.sourceRef.slice("submission-record:".length);
    return isApplicationFactUuid(id) ? [id] : [];
  });
  if (!ids.length) return new Set();
  try {
    const rows = await query<{ ref: string }>(`SELECT f.candidate_id::text || ':' || f.id::text || ':' ||
        f.revision::text || ':' || f.source_ref AS ref
      FROM candidate_submission_records rec
      JOIN candidate_application_facts f ON f.candidate_id=rec.candidate_id AND f.id=rec.application_fact_id
        AND f.revision=rec.application_fact_revision AND f.source_kind='document'
        AND f.source_ref='submission-record:' || rec.id::text
      WHERE rec.id=ANY($1::uuid[]) AND rec.approved_at IS NOT NULL AND rec.dismissed_at IS NULL
        AND lower(trim(rec.field_type)) NOT IN ('hidden','file','password')
        AND ((lower(trim(rec.question))=ANY($2::text[]) AND lower(trim(f.question))=ANY($2::text[]))
          OR (lower(trim(rec.question)) IN ('first name','last name') AND lower(trim(f.question))=lower(trim(rec.question))))
        AND trim(rec.answer)=(f.answer_value #>> '{}')
        AND f.review_state='approved' AND f.disposition='known' AND f.job_id IS NULL
        AND (f.expires_at IS NULL OR f.expires_at>now())
        AND NOT EXISTS (SELECT 1 FROM candidate_application_facts n WHERE n.id=f.id AND n.revision>f.revision)`,
    [ids, applicationQuestionAliases("Phone")]);
    return new Set(rows.map(row => row.ref));
  } catch (cause) {
    // Keep the question open in pre-recording or pre-dismissal schemas.
    if (["42P01", "42703"].includes((cause as { code?: string })?.code ?? "")) return new Set();
    throw cause;
  }
}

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
  recordings: ReadonlySet<string>, facts: readonly CandidateApplicationFact[],
): boolean {
  if (fact.jobId !== null || !fact.reviewedAt || !Number.isFinite(Date.parse(fact.reviewedAt)) ||
      !label.trim() || /^(?:n\/?a|not applicable|not available|unknown|decline|prefer not to answer)$/i.test(label.trim())) return false;
  const key = applicationQuestionKey(question);
  if (applicationQuestionKey(fact.question) !== key) return false;
  const profileField = Object.entries(APPLICATION_FACT_PROFILE_FIELDS).find(([, name]) => applicationQuestionKey(name) === key)?.[0] as keyof ApplicationFactProfile | undefined;
  const currentValue = profileField && profile[profileField];
  if (currentValue?.trim() && (profileField === "phone" ? !sameApplicationPhone(currentValue, label) : currentValue.trim() !== label)) return false;
  // An equivalent submission may sort ahead of an AE answer the same posting
  // already rejected. Check all current approvals for that failed request.
  if (recordedContacts.has(key) && requestIds.size && facts.some(row => {
    if (row.candidateId !== fact.candidateId || row.reviewState !== "approved" || row.sourceKind !== "document" ||
        !row.sourceRef.startsWith("staff-entry:") || applicationQuestionKey(row.question) !== key) return false;
    const request = row.sourceRef.match(/:worker-request:([^:]+)$/)?.[1];
    return !!request && requestIds.has(request) && !facts.some(next => next.id === row.id && next.revision > row.revision);
  })) return false;
  if (fact.sourceKind === "profile") return !!profileField && fact.sourceRef === profileField;
  if (fact.sourceKind === "document") {
    if (recordedContacts.has(key) && !hasOptions && fact.sourceRef.startsWith("submission-record:")) {
      // A name part needs its own exact, approved value. Never derive it from
      // the full name or from the other part, even if one is missing.
      return (profileField === "phone" ? sameApplicationPhone(currentValue, label) : fact.value === label) &&
        recordings.has(`${fact.candidateId}:${fact.id}:${fact.revision}:${fact.sourceRef}`);
    }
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
