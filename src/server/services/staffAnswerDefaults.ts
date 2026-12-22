import {
  APPLICATION_FACT_PROFILE_FIELDS, APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionKey, formatApplicationFactValue,
  identicalTravelAnswers, normalizeApplicationQuestion, resolveApplicationFacts, type ApplicationFactProfile, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { reusableProfessionalAnswer } from "./reportedAnswerReuse";
import { exactReportedOption, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { STAFF_REVIEW_PREFIX, type ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";
import type { GlobalApplicationAnswer } from "./candidateApplicationFactsService";
import { travelOptionAnswer, travelQuestionKey } from "@/lib/travelQuestions";

export function staffAnswerDefaults(
  candidateId: string, profile: ApplicationFactProfile, facts: readonly CandidateApplicationFact[],
  pendingEntries: readonly { question: string }[], choicesByKey: ReadonlyMap<string, ReportedQuestionChoices>,
  shared: readonly GlobalApplicationAnswer[],
  screeningReportedAt?: ReadonlyMap<string, number>,
): ReusableTicketAnswer[] {
  // A shared personal answer is an editable suggestion on this ticket only.
  // Never replace a local answer, refusal, stale record or profile value.
  const personal = facts.filter(f => f.candidateId === candidateId && f.section !== APPLICATION_PROFILE_NOTES_SECTION);
  const owned = new Set(personal.map(f => applicationQuestionKey(f.question)));
  for (const [key, label] of Object.entries(APPLICATION_FACT_PROFILE_FIELDS)) {
    if (profile[key as keyof typeof profile]?.trim()) owned.add(applicationQuestionKey(label));
  }
  const defaults = shared.filter(row => row.state === "active" && row.sourceRef?.startsWith(STAFF_REVIEW_PREFIX));
  const reusableAnswers: ReusableTicketAnswer[] = [];
  // Never expose profile values in the historical question list. Only an
  // active, assigned ticket may offer a prior private answer for manual review.
  const local = screeningReportedAt?.size && pendingEntries.length && owned.size
    ? resolveApplicationFacts(personal, candidateId, "", profile, pendingEntries.map(entry => entry.question)) : undefined;
  for (const { question } of pendingEntries) {
    const key = applicationQuestionKey(question);
    const report = choicesByKey.get(key);
    if (owned.has(key)) {
      const proof = local?.evidence[question];
      const observed = screeningReportedAt?.get(key);
      if (!proof || !observed) continue;
      const active = personal.filter(f => f.reviewState !== "revoked" && applicationQuestionKey(f.question) === key);
      if (travelQuestionKey(question)) {
        const saved = active.find(f => f.id === proof.factId && f.revision === proof.revision);
        if (!saved || saved.value === null || !identicalTravelAnswers(active) ||
            active.some(f => !f.reviewedAt || !(Date.parse(f.reviewedAt) <= observed))) continue;
        if (report) {
          const choice = report.question === question && !report.ambiguousChoices?.length &&
            travelOptionAnswer(local!.answers[question], report.choices);
          if (choice) reusableAnswers.push({ question, valueType: "option", answer: choice, source: "candidate" });
        } else reusableAnswers.push({ question, valueType: saved.valueKind, answer: saved.value, source: "candidate" });
        continue;
      }
      const [fact] = active;
      if (active.length !== 1 || fact.id !== proof.factId || fact.revision !== proof.revision || fact.jobId !== null ||
          !fact.reviewedAt || !(Date.parse(fact.reviewedAt) <= observed) || fact.value === null ||
          normalizeApplicationQuestion(fact.question) !== normalizeApplicationQuestion(question) ||
          !(fact.sourceKind === "candidate_attested" || (fact.sourceKind === "document" && fact.sourceRef.startsWith("staff-entry:")))) continue;
      const label = formatApplicationFactValue(fact.value);
      if (!reusableProfessionalAnswer(question, label)) continue;
      if (report) {
        if (!["option", "text", "boolean"].includes(fact.valueKind)) continue;
        const choice = report.question === question && exactReportedOption(report, label);
        if (choice) reusableAnswers.push({ question, valueType: "option", answer: choice, source: "candidate" });
      } else reusableAnswers.push({ question, valueType: fact.valueKind, answer: fact.value, source: "candidate" });
      continue;
    }
    const matches = defaults.filter(row => row.questionKey === normalizeApplicationQuestion(question) &&
      normalizeApplicationQuestion(row.question) === normalizeApplicationQuestion(question));
    if (matches.length !== 1 || matches[0].value === null) continue;
    const { value, valueKind } = matches[0];
    if (!report) reusableAnswers.push({ question, valueType: valueKind, answer: value });
    else {
      const exact = report.question === question && exactReportedOption(report, formatApplicationFactValue(value));
      if (exact) reusableAnswers.push({ question, valueType: "option", answer: exact });
    }
  }
  return reusableAnswers;
}
