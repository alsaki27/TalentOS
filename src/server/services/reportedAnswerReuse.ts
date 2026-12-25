import { employerSpecificQuestion } from "@/lib/writtenAnswer";
import { isDraftEvidence } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { isDurationQuestion } from "@/lib/ai/ai-apply-agents/experienceDuration";
import {
  APPLICATION_FACT_PROFILE_FIELDS, applicationQuestionAliases, applicationQuestionKey, isApplicationFactUuid,
  identicalTravelAnswers, normalizeApplicationQuestion, sameApplicationPhone,
  type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { query } from "@/server/db/neon";
import { travelAnswerBit, travelQuestionKey } from "@/lib/travelQuestions";
import { completeCompensationPeriod } from "@/lib/compensationPeriod";

// Resolve the exact approved recording once per desk/profile read. A citation
// string alone is insufficient. Never return raw recording values to callers.
const recordedContacts = new Set(["first name", "last name", "phone number", "location"]);

// A citation is staff-entered text. It cannot establish ownership on its own.
// Call after resolving current revisions and candidate-wide conflicts. The
// worker must keep the actual approved text, including any dialing prefix.
export function verifiedImportedProfilePhone(
  fact: CandidateApplicationFact, profile: ApplicationFactProfile, label: string,
): boolean {
  return fact.jobId === null && applicationQuestionKey(fact.question) === "phone number" &&
    fact.sourceKind === "document" && /^Candidates? Details(?: \([1-9]\d{0,3}\))?\.docx, Word paragraph [1-9]\d{0,6}$/i.test(fact.sourceRef) &&
    fact.reviewState === "approved" && !!fact.reviewedBy && !!fact.reviewedAt && Number.isFinite(Date.parse(fact.reviewedAt)) &&
    (!fact.expiresAt || Date.parse(fact.expiresAt) > Date.now()) && fact.disposition === "known" &&
    fact.valueKind === "text" && fact.value === label && sameApplicationPhone(profile.phone, label);
}

// Keep the city disclosure narrower than the worker's address parser. Never
// recover city from a street address, postal code, preferred location or job.
function recordedCity(value: unknown): value is string {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}]/u.test(value)) return false;
  const parts = value.split(",").map(part => part.trim());
  return parts.length <= 3 && parts.every(part => /^[\p{L}][\p{L}\p{M} .’'-]{0,79}$/u.test(part)) &&
    !/\b(?:street|avenue|road|drive|suite|apartment|boulevard|lane|po box|remote|hybrid|anywhere|nationwide)\b/i.test(value) &&
    !/^(?:unknown|none|na|not (?:available|applicable|specified|provided)|unspecified|tbd|usa?|united states)$/i.test(parts[0]);
}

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
    if (applicationQuestionKey(fact.question) === "location" && !recordedCity(fact.value)) return [];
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
          OR (lower(trim(rec.question)) IN ('first name','last name') AND lower(trim(f.question))=lower(trim(rec.question)))
          OR (lower(trim(rec.question))=ANY($3::text[]) AND lower(trim(f.question))=ANY($3::text[])
            AND lower(trim(rec.field_type)) IN ('text','textbox','search','combobox','autocomplete')
            AND coalesce(to_jsonb(rec)->>'field_key','') !~* '(hidden|password|employer|school|company|preferred|previous|reference|billing|shipping)'
            AND EXISTS (SELECT 1 FROM candidates c WHERE c.id=f.candidate_id
              AND trim(to_jsonb(c)->>'current_location')=trim(rec.answer)
              AND (nullif(trim(to_jsonb(c)->>'city'),'') IS NULL OR trim(to_jsonb(c)->>'city')
                IN (trim(rec.answer), trim(split_part(rec.answer,',',1)))))))
        AND trim(rec.answer)=(f.answer_value #>> '{}')
        AND f.review_state='approved' AND f.disposition='known' AND f.job_id IS NULL
        AND (f.expires_at IS NULL OR f.expires_at>now())
        AND NOT EXISTS (SELECT 1 FROM candidate_application_facts n WHERE n.id=f.id AND n.revision>f.revision)`,
    [ids, applicationQuestionAliases("Phone"), applicationQuestionAliases("Location")]);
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
  return contactKeys.has(key) || key === sponsorship || !!travelQuestionKey(question) || reusableProfessionalAnswer(question, question);
}

/** A repeated missing label alone does not invalidate a current personal
 * approval. Called only after resolving current revisions and checking the
 * exact menu. Never infer a response from an adjacent question or profile. */
export function priorPersonalAnswerApplies(
  question: string, label: string, fact: CandidateApplicationFact, profile: ApplicationFactProfile,
  hasOptions: boolean, requestIds: ReadonlySet<string>,
  recordings: ReadonlySet<string>, facts: readonly CandidateApplicationFact[],
): boolean {
  if (fact.jobId !== null || !fact.reviewedAt || employerSpecificQuestion(question) || !Number.isFinite(Date.parse(fact.reviewedAt)) ||
      !label.trim() || /^(?:n\/?a|not applicable|not available|unknown|decline|prefer not to answer)$/i.test(label.trim())) return false;
  const key = applicationQuestionKey(question);
  // The exact saved range may omit its period while another current approval
  // spells out that same range. Resolution returns the complete source intact.
  const periodSource = !hasOptions && fact.value === label && facts.some(row =>
    row.candidateId === fact.candidateId && row.reviewState === "approved" && row.disposition === "known" &&
    !!row.reviewedAt && !!row.reviewedBy && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now()) &&
    applicationQuestionKey(row.question) === key &&
    !facts.some(next => next.id === row.id && next.revision > row.revision) &&
    completeCompensationPeriod(question, row.value, [fact]) === fact);
  if (periodSource && (fact.sourceKind === "candidate_attested" ||
      fact.sourceKind === "document" && fact.sourceRef.startsWith("staff-entry:"))) {
    const request = fact.sourceRef.match(/:worker-request:([^:]+)$/)?.[1];
    return !request || !requestIds.has(request);
  }
  if (applicationQuestionKey(fact.question) !== key) return false;
  const profileField = Object.entries(APPLICATION_FACT_PROFILE_FIELDS).find(([, name]) => applicationQuestionKey(name) === key)?.[0] as keyof ApplicationFactProfile | undefined;
  const currentValue = profileField && profile[profileField];
  if (currentValue?.trim() && (profileField === "phone" ? !sameApplicationPhone(currentValue, label) : currentValue.trim() !== label)) return false;
  // An equivalent submission may sort ahead of an AE answer the same posting
  // already rejected. Check all current approvals for that failed request.
  if ((recordedContacts.has(key) || travelQuestionKey(question)) && requestIds.size && facts.some(row => {
    if (row.candidateId !== fact.candidateId || row.reviewState !== "approved" || row.sourceKind !== "document" ||
        !row.sourceRef.startsWith("staff-entry:") || applicationQuestionKey(row.question) !== key) return false;
    const request = row.sourceRef.match(/:worker-request:([^:]+)$/)?.[1];
    return !!request && requestIds.has(request) && !facts.some(next => next.id === row.id && next.revision > row.revision);
  })) return false;
  if (fact.sourceKind === "profile") return !!profileField && fact.sourceRef === profileField;
  if (fact.sourceKind === "document") {
    if (profileField === "phone" && !hasOptions && verifiedImportedProfilePhone(fact, profile, label)) return true;
    if (recordedContacts.has(key) && (!hasOptions || key === "location") && fact.sourceRef.startsWith("submission-record:")) {
      // The caller checks the current portal's exact unambiguous menu label.
      // An independently saved city cannot disagree with the recorded label.
      if (key === "location" && (!recordedCity(label) || facts.some(row =>
        row.candidateId === fact.candidateId && row.reviewState !== "revoked" &&
        /^(?:city|city\/region|current city|city of residence|city where you live|current location)$/.test(applicationQuestionKey(row.question)) &&
        (row.reviewState !== "approved" || row.disposition !== "known" ||
          (row.expiresAt && !(Date.parse(row.expiresAt) > Date.now())) ||
          (row.value !== label && row.value !== label.split(",")[0].trim()))))) return false;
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
  if (travelQuestionKey(question)) {
    const active = facts.filter(row => row.candidateId === fact.candidateId && row.reviewState !== "revoked" &&
      applicationQuestionKey(row.question) === key && !facts.some(next => next.id === row.id && next.revision > row.revision));
    return travelAnswerBit(label) !== undefined && identicalTravelAnswers(active);
  }
  return (hasOptions || fact.valueKind !== "option") &&
    normalizeApplicationQuestion(question) === normalizeApplicationQuestion(fact.question) &&
    reusableProfessionalAnswer(question, label);
}
