import {
  APPLICATION_FACT_PROFILE_FIELDS, APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionKey, formatApplicationFactValue,
  normalizeApplicationQuestion, type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { exactReportedOption, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { STAFF_REVIEW_PREFIX, type ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";
import type { GlobalApplicationAnswer } from "./candidateApplicationFactsService";

export function staffAnswerDefaults(
  candidateId: string, profile: ApplicationFactProfile, facts: readonly CandidateApplicationFact[],
  pendingEntries: readonly { question: string }[], choicesByKey: ReadonlyMap<string, ReportedQuestionChoices>,
  shared: readonly GlobalApplicationAnswer[],
): ReusableTicketAnswer[] {
  // A shared personal answer is an editable suggestion on this ticket only.
  // Never replace a local answer, refusal, stale record or profile value.
  const owned = new Set(facts.filter(f => f.candidateId === candidateId && f.section !== APPLICATION_PROFILE_NOTES_SECTION)
    .map(f => applicationQuestionKey(f.question)));
  for (const [key, label] of Object.entries(APPLICATION_FACT_PROFILE_FIELDS)) {
    if (profile[key as keyof typeof profile]?.trim()) owned.add(applicationQuestionKey(label));
  }
  const defaults = shared.filter(row => row.state === "active" && row.sourceRef?.startsWith(STAFF_REVIEW_PREFIX));
  const reusableAnswers: ReusableTicketAnswer[] = [];
  for (const { question } of pendingEntries) {
    const key = applicationQuestionKey(question);
    if (owned.has(key)) continue;
    const matches = defaults.filter(row => row.questionKey === normalizeApplicationQuestion(question) &&
      normalizeApplicationQuestion(row.question) === normalizeApplicationQuestion(question));
    if (matches.length !== 1 || matches[0].value === null) continue;
    const { value, valueKind } = matches[0];
    const report = choicesByKey.get(key);
    if (!report) reusableAnswers.push({ question, valueType: valueKind, answer: value });
    else {
      const exact = report.question === question && exactReportedOption(report, formatApplicationFactValue(value));
      if (exact) reusableAnswers.push({ question, valueType: "option", answer: exact });
    }
  }
  return reusableAnswers;
}
