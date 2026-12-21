import type { AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import { getAiTicketQuestionsForApplications } from "./aiApplyTicketAnswers";

type Row = { id: string; candidates?: { id: string } | null; ai_apply?: AiApplyActivity | null; current?: boolean };

// Keep the historical report intact. Only expose current question labels,
// never approved answers or matcher suggestions, to the answer action.
export async function withQueueQuestions<T extends { id: string }>(items: T[], assignedTo?: string) {
  // The repository's shared ApplicationRow type omits the AI view projection.
  const targets = (items as (T & Row)[]).filter(({ current, ai_apply: run }) =>
    current !== false && run?.requestId && run.status === "needs_human" && run.missingQuestions?.length &&
    (run.reason === "missing_required_answers" || run.reason === "missing_verified_contact") &&
    !run.submissionStartedAt && !run.receiptConfirmedAt && !run.receiptReference);
  if (!targets.length) return items;
  const actions = new Map<string, string[] | null>(targets.map(row => [row.id, null]));
  try {
    const data = await getAiTicketQuestionsForApplications([...actions.keys()], assignedTo,
      { questionsOnly: true, includeResolved: true });
    for (const row of targets) {
      const result = data.get(row.id);
      if (result && result.runId === row.ai_apply?.requestId && result.candidateId === row.candidates?.id &&
          result.questions.every(q => row.ai_apply!.missingQuestions.includes(q))) actions.set(row.id, result.questions);
    }
  } catch {
    // A question lookup failure must not hide the queue or authorize a stale editor.
    console.warn("[AI Apply] Pending question check unavailable.");
  }
  return (items as (T & Row)[]).map(row => actions.has(row.id)
    ? { ...row, ai_apply: { ...row.ai_apply, pendingQuestions: actions.get(row.id) } } : row);
}
