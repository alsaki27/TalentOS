import { queryOne, query } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  buildQuestionNormaliserUserText, guardQuestionNormaliser, NORMALISER_CATALOGUE, parseQuestionNormaliser,
  QUESTION_NORMALISER_SYSTEM, questionNormaliserSchema, type NormaliserInput, type NormaliserOutput,
} from "@/lib/ai/ai-apply-agents/questionNormaliser";
import { redactAnswerText } from "@/lib/ai/ai-apply-agents/answerPromptData";
import { applicationQuestionKey } from "@/lib/candidateApplicationFacts";
import { declarationKeys, STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { recordAiApplyAgentSuggestion } from "./aiApplySuggestions";
import { listQuestionAliases } from "./questionAliases";

export const QUESTION_NORMALISER_ID = "ai_apply_question_normaliser";
const promptVersion = "question-normaliser-v1";

export async function runQuestionNormaliser(source: { requestId: string; applicationId: string; candidateId: string }) {
  const { mode } = await getAiApplyAgentSetting(QUESTION_NORMALISER_ID);
  if (mode !== "shadow" && mode !== "suggest") return null;
  const stopped = await queryOne<{ result: { missingQuestions?: unknown; missingQuestionChoices?: unknown }; company: string | null }>(
    `SELECT q.result,j.company FROM browser_worker_queue_jobs q
       JOIN applications a ON a.id=q.application_id AND a.candidate_id=q.candidate_id
       JOIN jobs j ON j.id=a.job_id
      WHERE q.id=$1::uuid AND a.id=$2::uuid AND a.candidate_id=$3::uuid AND q.status='needs_human'
        AND q.result->>'reason'='missing_required_answers'`,
    [source.requestId, source.applicationId, source.candidateId]);
  if (!stopped || !Array.isArray(stopped.result.missingQuestions)) return null;
  const reports = Array.isArray(stopped.result.missingQuestionChoices) ? stopped.result.missingQuestionChoices as Array<{ question?: unknown; choices?: unknown }> : [];
  // Wordings already known, confirmed, or put to a person before are never asked about again.
  const known = new Set([
    ...STANDARD_DECLARATIONS.flatMap(item => [...declarationKeys(item)]),
    ...(await listQuestionAliases()).map(alias => applicationQuestionKey(alias.question)),
    ...(await query<{ question: string }>(
      `SELECT payload->>'question' AS question FROM ai_apply_agent_suggestions WHERE automation_id=$1`, [QUESTION_NORMALISER_ID]))
      .map(row => applicationQuestionKey(row.question)),
  ]);
  const asked: Array<{ raw: string; label: string; options: string[] }> = [];
  for (const raw of stopped.result.missingQuestions) {
    if (typeof raw !== "string" || !raw.trim() || known.has(applicationQuestionKey(raw))) continue;
    known.add(applicationQuestionKey(raw));
    const choices = reports.find(report => report?.question === raw)?.choices;
    asked.push({ raw, label: redactAnswerText(raw).slice(0, 400), options: Array.isArray(choices)
      ? choices.filter((choice): choice is string => typeof choice === "string").slice(0, 20).map(choice => choice.slice(0, 240)) : [] });
    if (asked.length === 10) break;
  }
  if (!asked.length) return null;
  const input: NormaliserInput = { employer: stopped.company ?? "", questions: asked.map((question, i) =>
    ({ i, label: question.label, control: question.options.length ? "choice" : "text", options: question.options })) };
  const run = await runAiApplyAgent<NormaliserInput, NormaliserOutput>({
    automationId: QUESTION_NORMALISER_ID, promptVersion, input, context: { applicationId: source.applicationId },
    candidateId: source.candidateId, system: QUESTION_NORMALISER_SYSTEM, buildUserText: buildQuestionNormaliserUserText,
    responseSchema: questionNormaliserSchema, parse: parseQuestionNormaliser, guard: guardQuestionNormaliser,
    summarize: output => ({ sent: output.matches.length, matched: output.matches.filter(match => match.key !== "none").length }),
    confidence: output => Math.min(1, ...output.matches.filter(match => match.key !== "none").map(match => match.confidence)),
    // One run can propose several wordings, so the suggestions are written below.
    actsInLease: true, autoAllowed: false, maxTokens: 1500, timeoutMs: 30000,
  });
  if (run.mode !== "suggest" || run.outcome !== "ok" || !run.output || !run.runId) return run;
  for (const match of run.output.matches.filter(item => item.key !== "none")) {
    const entry = NORMALISER_CATALOGUE.find(item => item.key === match.key)!;
    const declaration = STANDARD_DECLARATIONS.find(item => item.key === match.key)!;
    await recordAiApplyAgentSuggestion({ runId: run.runId, automationId: QUESTION_NORMALISER_ID,
      applicationId: source.applicationId, candidateId: source.candidateId, sourceRequestId: source.requestId,
      kind: "question_alias", payload: { question: asked[match.i].raw, declarationKey: match.key,
        declarationQuestion: declaration.question }, evidence: { meaning: entry.meaning, confidence: match.confidence } });
  }
  return run;
}
