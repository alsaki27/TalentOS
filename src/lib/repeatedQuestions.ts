import type { ReportedQuestionChoices } from "./applicationQuestionChoices";
import { applicationQuestionKey, normalizeApplicationQuestion } from "./candidateApplicationFacts";
import { employerSpecificQuestion } from "./writtenAnswer";

type Ticket = { candidate_id: string; app_number: number | null; questions?: string[]; questionIndices?: number[];
  missingQuestionChoices?: ReportedQuestionChoices[] };

/**
 * An approved answer belongs to the candidate, so one approval clears the same
 * question on all of their tickets. Ask it on the first ticket only. The same
 * words with other choices, or about the employer, are a different question.
 * Tickets in `keepWhole` are shown unchanged.
 */
export function withoutRepeatedQuestions<T extends Ticket>(tickets: T[], keepWhole: (ticket: T) => boolean = () => false): (T & { alsoAnswers?: (number | null)[] })[] {
  const first = new Map<string, { also: (number | null)[] }>();
  return tickets.flatMap(ticket => {
    if (!ticket.questions?.length || keepWhole(ticket)) return [ticket];
    const also: (number | null)[] = [];
    const keep = ticket.questions.flatMap((question, i) => {
      if (employerSpecificQuestion(question)) return [i];
      const report = ticket.missingQuestionChoices?.find(item => item.question === question);
      const key = JSON.stringify([ticket.candidate_id, applicationQuestionKey(question),
        report?.choices.map(normalizeApplicationQuestion).sort() ?? null, report?.ambiguousChoices ?? []]);
      const seen = first.get(key);
      if (!seen) { first.set(key, { also }); return [i]; }
      if (seen.also !== also && !seen.also.includes(ticket.app_number)) seen.also.push(ticket.app_number);
      return seen.also === also ? [i] : [];
    });
    if (!keep.length) return [];
    return [{ ...ticket, alsoAnswers: also, questions: keep.map(i => ticket.questions![i]),
      questionIndices: keep.map(i => ticket.questionIndices?.[i] ?? i) }];
  });
}
