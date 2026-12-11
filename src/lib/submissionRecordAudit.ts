import { applicationQuestionKey } from "./candidateApplicationFacts";
import { SENSITIVE_SUBMISSION_FIELD } from "./submissionRecords";

/** Historical browser entries are observations, never approved answers or receipts. */
export interface AuditedSubmissionEvent {
  id: string;
  candidateId: string;
  instanceId: string;
  question: string;
  answer: string;
  pageUrl: string;
  fieldKey: string;
  fieldType: string;
  eventType: string;
  recordedAt: string;
}

export interface ObservedAnswerGroup {
  candidateId: string;
  portalOrigin: string;
  questionKey: string;
  question: string;
  answers: { value: string; eventIds: string[]; latestAt: string }[];
  conflict: boolean;
  requiresReference: boolean;
}

const referenceQuestion = /\b(?:references?|referees?|supervisor(?:'s)?|manager(?:'s)?\s+(?:name|email|phone)|may\s+(?:we|i)\s+contact\s+(?:your|this|the)\s+(?:employer|manager|supervisor))\b/i;
const ignoredFieldType = new Set(["hidden", "password", "file"]);

export function summarizeSubmissionObservations(events: readonly AuditedSubmissionEvent[]): ObservedAnswerGroup[] {
  const latestFieldEvent = new Map<string, AuditedSubmissionEvent & { portalOrigin: string; questionKey: string }>();
  for (const event of events) {
    if (!event.candidateId || !event.instanceId || !event.question.trim() || !event.answer.trim() ||
        event.answer.length > 1500 || ignoredFieldType.has(event.fieldType.toLowerCase()) ||
        SENSITIVE_SUBMISSION_FIELD.test(`${event.question} ${event.fieldKey} ${event.fieldType}`)) continue;
    let portalOrigin: string;
    try {
      const url = new URL(event.pageUrl);
      if (url.protocol !== "https:" || url.username || url.password) continue;
      portalOrigin = url.origin;
    } catch { continue; }
    const questionKey = applicationQuestionKey(event.question);
    const fieldKey = `${event.candidateId}\u0000${event.instanceId}\u0000${portalOrigin}\u0000${questionKey}\u0000${event.fieldKey}`;
    const prior = latestFieldEvent.get(fieldKey);
    if (!prior || event.recordedAt > prior.recordedAt ||
        (event.recordedAt === prior.recordedAt && event.id > prior.id)) {
      latestFieldEvent.set(fieldKey, { ...event, portalOrigin, questionKey });
    }
  }
  const groups = new Map<string, ObservedAnswerGroup>();
  for (const event of latestFieldEvent.values()) {
    const key = `${event.candidateId}\u0000${event.portalOrigin}\u0000${event.questionKey}`;
    let group = groups.get(key);
    if (!group) {
      group = { candidateId: event.candidateId, portalOrigin: event.portalOrigin,
        questionKey: event.questionKey, question: event.question, answers: [], conflict: false,
        requiresReference: referenceQuestion.test(event.question) };
      groups.set(key, group);
    }
    const answer = event.answer.normalize("NFKC").trim().replace(/\s+/g, " ");
    let variant = group.answers.find(item => item.value === answer);
    if (!variant) {
      variant = { value: answer, eventIds: [], latestAt: event.recordedAt };
      group.answers.push(variant);
    }
    variant.eventIds.push(event.id);
    if (event.recordedAt > variant.latestAt) variant.latestAt = event.recordedAt;
  }
  for (const group of groups.values()) {
    group.conflict = group.answers.length > 1;
    group.answers.sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.value.localeCompare(b.value));
    for (const answer of group.answers) answer.eventIds.sort();
  }
  return [...groups.values()].sort((a, b) => a.candidateId.localeCompare(b.candidateId) ||
    a.portalOrigin.localeCompare(b.portalOrigin) || a.questionKey.localeCompare(b.questionKey));
}
