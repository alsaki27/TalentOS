import { applicationQuestionKey } from "./candidateApplicationFacts";
import { SENSITIVE_SUBMISSION_FIELD } from "./submissionRecords";

/** Recorder events are observations, never approved facts or receipts. */
export interface AuditedSubmissionEvent {
  id: string; candidateId: string; instanceId: string; question: string; answer: string;
  pageUrl: string; fieldKey: string; fieldType: string; eventType: string; recordedAt: string;
}
export interface CandidateAuditIdentity { candidateId: string; emails: readonly string[] }
export type ObservationReviewStatus = "review_single_site" | "review_cross_site" | "identity_hold" |
  "conflict" | "already_saved" | "personal_data_hold" | "narrative_hold";
export interface ObservedAnswerGroup {
  candidateId: string; questionKey: string; question: string; proposedAnswer: string | null;
  valueKind: "text" | "option"; status: ObservationReviewStatus; observations: number;
  sites: number; sourceEventIds: string[]; lastObservedAt: string;
}
export interface SubmissionObservationAudit {
  latestFields: number; groups: ObservedAnswerGroup[]; skipped: Record<string, number>;
}

const blockedHosts = new Set(["www.google.com", "mail.google.com", "excel.officeapps.live.com",
  "chatgpt.com", "skarion-talent-os.skarion-talentos.workers.dev"]);
const genericQuestion = /^(?:yes|no|month|day|year|city|state|country|email|phone|first name|last name|unlabelled field|ask anything|search|message body|please specify|if applicable,? please provide info\.?)$/i;
const questionStart = /^(?:are|do|does|did|have|has|will|would|can|could|is|what|which|where|when|why|how|please|describe|tell|if)\b/i;
const restrictedQuestion = /gender|\brace\b|ethnic|disab|veteran|birth|\bage\b|citizen|visa|sponsor|authori[sz]|work permit|reference|supervisor|salary|compensation|\bpay\b|wage|\bbank\b|\btax\b|start|experience|relocat|travel|hours|working day|social security|ssn|password|passcode|verification|security clearance/i;
const jobSpecificQuestion = /this (?:role|position|job)|our company|our team|work(?:ed)? for us|appl(?:y|ied) (?:to|for) (?:us|this)|how did you hear about (?:us|this|the|our)|why (?:do|would) you want to (?:work|join)/i;
const emailInAnswer = /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/;
const opaqueAnswer = /^(?:[a-f0-9]{24,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const compact = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ");

function selectedValue(event: AuditedSubmissionEvent): { question: string; answer: string; kind: "text" | "option" } | null {
  let question = compact(event.question);
  const type = event.fieldType.toLowerCase();
  let answer: string;
  let kind: "text" | "option";
  if (type === "radio" || type === "checkbox") {
    let value: unknown;
    try { value = JSON.parse(event.answer); } catch { return null; }
    if (type === "checkbox" || !value || typeof value !== "object" || Array.isArray(value) ||
        (value as Record<string, unknown>).checked !== true) return null;
    question = question.split(" — ", 1)[0];
    answer = compact(String((value as Record<string, unknown>).value ?? ""));
    kind = "option";
  } else if (type === "select-one" || type === "select-multiple") {
    let value: unknown;
    try { value = JSON.parse(event.answer); } catch { return null; }
    if (type !== "select-one" || !Array.isArray(value) || value.length !== 1 ||
        !value[0] || typeof value[0] !== "object" || Array.isArray(value[0])) return null;
    const option = value[0] as Record<string, unknown>;
    answer = compact(String(option.text || option.value || ""));
    kind = "option";
  } else if (["text", "textbox", "textarea", "number", "date", "month"].includes(type)) {
    answer = compact(event.answer);
    kind = "text";
  } else return null;
  if (!question || !answer || question.length > 400 || answer.length > 1500 ||
      question.includes(" — ") || /^(?:select|select one|choose|choose one|please select|--)$/i.test(answer) ||
      opaqueAnswer.test(answer)) return null;
  return { question, answer, kind };
}

/** Same conservative controls as the prior read-only 18,818-event audit. */
export function summarizeSubmissionObservations(
  events: readonly AuditedSubmissionEvent[], identities: readonly CandidateAuditIdentity[] = [],
  savedQuestions: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  trustedHosts?: ReadonlySet<string>,
): SubmissionObservationAudit {
  const identity = new Map(identities.map(item => [item.candidateId, new Set(item.emails.map(v => compact(v).toLowerCase()))]));
  const latest = new Map<string, AuditedSubmissionEvent>();
  for (const event of events) {
    if (!event.candidateId || !event.instanceId || !event.fieldKey || !event.pageUrl) continue;
    const field = [event.candidateId, event.instanceId, event.pageUrl, event.fieldKey].join("\u0000");
    const prior = latest.get(field);
    if (!prior || new Date(event.recordedAt).getTime() > new Date(prior.recordedAt).getTime() ||
        (event.recordedAt === prior.recordedAt && event.id > prior.id)) latest.set(field, event);
  }
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const emailChecks = new Map<string, { total: number; matches: number }>();
  type Observation = { question: string; answer: string; kind: "text" | "option"; host: string; eventId: string; recordedAt: string };
  const groups = new Map<string, Observation[]>();
  for (const event of latest.values()) {
    let host: string;
    try {
      const url = new URL(event.pageUrl);
      if (url.protocol !== "https:" || url.username || url.password) { skip("invalid_origin"); continue; }
      host = url.hostname.toLowerCase();
    } catch { skip("invalid_origin"); continue; }
    if (event.fieldType.toLowerCase() === "email" && compact(event.answer)) {
      const check = emailChecks.get(event.candidateId) ?? { total: 0, matches: 0 };
      check.total++;
      if (identity.get(event.candidateId)?.has(compact(event.answer).toLowerCase())) check.matches++;
      emailChecks.set(event.candidateId, check);
    }
    if (blockedHosts.has(host)) { skip("non_application_page"); continue; }
    if (trustedHosts && !trustedHosts.has(host)) { skip("unverified_application_origin"); continue; }
    if (SENSITIVE_SUBMISSION_FIELD.test(`${event.question} ${event.fieldKey} ${event.fieldType}`)) {
      skip("sensitive_field"); continue;
    }
    const parsed = selectedValue(event);
    if (!parsed) { skip("unsupported_control"); continue; }
    if (genericQuestion.test(parsed.question) || !questionStart.test(parsed.question)) {
      skip("generic_or_fragment_label"); continue;
    }
    if (restrictedQuestion.test(parsed.question)) { skip("restricted_question"); continue; }
    if (jobSpecificQuestion.test(parsed.question)) { skip("job_specific_question"); continue; }
    const questionKey = applicationQuestionKey(parsed.question.replace(/[ *:]+$/, ""));
    const groupKey = `${event.candidateId}\u0000${questionKey}`;
    const observations = groups.get(groupKey) ?? [];
    observations.push({ ...parsed, host, eventId:event.id, recordedAt:new Date(event.recordedAt).toISOString() });
    groups.set(groupKey, observations);
  }
  const out: ObservedAnswerGroup[] = [];
  for (const [groupKey, observations] of groups) {
    const [candidateId, questionKey] = groupKey.split("\u0000");
    const answers = new Set(observations.map(item => item.answer.toLowerCase()));
    const hosts = new Set(observations.map(item => item.host));
    const check = emailChecks.get(candidateId);
    const latestObservation = observations.reduce((a, b) => a.recordedAt >= b.recordedAt ? a : b);
    const status: ObservationReviewStatus = check && check.total >= 2 && check.matches === 0 ? "identity_hold" :
      answers.size > 1 ? "conflict" : savedQuestions.get(candidateId)?.has(questionKey) ? "already_saved" :
      emailInAnswer.test(latestObservation.answer) ? "personal_data_hold" :
      latestObservation.answer.length > 300 ? "narrative_hold" :
      hosts.size >= 2 ? "review_cross_site" : "review_single_site";
    out.push({ candidateId, questionKey, question:latestObservation.question,
      proposedAnswer:status.startsWith("review_") ? latestObservation.answer : null,
      valueKind:latestObservation.kind, status, observations:observations.length, sites:hosts.size,
      sourceEventIds:observations.map(item => item.eventId).sort(), lastObservedAt:latestObservation.recordedAt });
  }
  out.sort((a, b) => a.candidateId.localeCompare(b.candidateId) || a.questionKey.localeCompare(b.questionKey));
  return { latestFields:latest.size, groups:out, skipped };
}
