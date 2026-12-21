import { query } from "@/server/db/neon";
import { matchedDuration } from "@/lib/ai/ai-apply-agents/experienceDuration";
import { applicationQuestionKey, formatApplicationFactValue, type ApplicationFactValue, type ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import { exactReportedOption, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { answerMatcherInputHash, runAnswerMatcher, type AnswerMatcherInput, type AnswerMatcherOutput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";

export type AnswerMatcherReuseSuggestion = AiApplyAnswerMatchSuggestion;

export interface AnswerMatcherSourceValue {
  value: ApplicationFactValue;
  valueKind: ApplicationFactValueKind;
  question: string;
  sourceType: "candidate_fact" | "global_answer";
}

export interface AnswerMatcherBatchTask {
  applicationId: string;
  candidateId: string;
  userId?: string;
  runId: string;
  input: AnswerMatcherInput;
  choices: ReportedQuestionChoices[];
  answerValues: Map<string, AnswerMatcherSourceValue>;
}

interface CachedRun {
  application_id: string;
  input_hash: string;
  run_id: string;
  mode: string;
  outcome: string;
  suggestion_id: string | null;
  suggestion_status: string | null;
  payload: unknown;
  decided_match_indexes: number[];
}

const MAX_NEW_RUNS_PER_BATCH = 3;
const MIN_SUGGESTION_CONFIDENCE = 0.92;
const inFlight = new Map<string, Promise<AnswerMatcherReuseSuggestion[]>>();

/**
 * Runs at most three new matches per desk refresh. Identical input hashes are
 * read from the recent run ledger, so the five-second AE desk poll cannot
 * repeatedly invoke the model for the same ticket facts and options.
 */
export async function getAnswerMatcherSuggestionsForBatch(
  tasks: readonly AnswerMatcherBatchTask[],
): Promise<Map<string, AnswerMatcherReuseSuggestion[]>> {
  const result = new Map<string, AnswerMatcherReuseSuggestion[]>();
  if (!tasks.length) return result;

  try {
    const setting = await getAiApplyAgentSetting("ai_apply_answer_matcher");
    if (setting.mode === "off") return result;

    // The click-to-approve endpoint binds each suggestion to the current
    // first 20 pending questions. Hash the same page the matcher processes,
    // otherwise the desk misses its cached result on every refresh.
    const taskDigests = tasks.map(task => {
      const input = { ...task.input, questions: task.input.questions.slice(0, 20).map(q => ({
        question: q.question.slice(0, 400), ...(q.options && { options: q.options.slice(0, 20) }),
      })) };
      return { task: { ...task, input }, inputHash: answerMatcherInputHash(input) };
    });
    const applicationIds = [...new Set(tasks.map((task) => task.applicationId))];
    const cached = await query<CachedRun>(
      `SELECT DISTINCT ON (r.application_id, r.summary->>'inputHash')
          r.application_id, r.summary->>'inputHash' AS input_hash, r.id AS run_id,
          r.mode, r.outcome, s.id AS suggestion_id, s.status AS suggestion_status, s.payload, s.decided_match_indexes
       FROM ai_apply_agent_runs r
       LEFT JOIN LATERAL (
         SELECT s.id, s.status, s.payload,
           ARRAY(SELECT d.match_index FROM ai_apply_answer_match_decisions d
                  WHERE d.suggestion_id=s.id ORDER BY d.match_index) AS decided_match_indexes
         FROM ai_apply_agent_suggestions s
          WHERE s.run_id = r.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1
       ) s ON true
       WHERE r.automation_id = 'ai_apply_answer_matcher'
         AND r.application_id = ANY($1::uuid[])
         AND r.created_at >= now() - interval '30 minutes'
         AND r.summary ? 'inputHash'
       ORDER BY r.application_id, r.summary->>'inputHash', r.created_at DESC, r.id DESC`,
      [applicationIds],
    );
    const cachedByKey = new Map(cached.map((row) => [`${row.application_id}:${row.input_hash}`, row]));
    let started = 0;
    const pending: Promise<void>[] = [];

    for (const { task, inputHash } of taskDigests) {
      const prior = cachedByKey.get(`${task.applicationId}:${inputHash}`);
      if (prior) {
        const suggestions = prior.mode === "suggest" && prior.outcome === "ok" && prior.suggestion_status === "proposed"
          ? materializeSuggestions(readStoredMatches(prior.payload, task,
            new Set((prior.decided_match_indexes ?? []).map(Number))), task,
            prior.run_id, prior.suggestion_id!)
          : [];
        if (suggestions.length) result.set(task.applicationId, suggestions);
        continue;
      }
      const flightKey = `${task.applicationId}:${inputHash}`;
      const existingFlight = inFlight.get(flightKey);
      if (existingFlight) {
        pending.push(existingFlight.then((suggestions) => { if (suggestions.length) result.set(task.applicationId, suggestions); }));
        continue;
      }
      if (started >= MAX_NEW_RUNS_PER_BATCH) continue;
      started++;
      const flight = (async (): Promise<AnswerMatcherReuseSuggestion[]> => {
        const run = await runAnswerMatcher(task.input, {
          userId: task.userId,
          applicationId: task.applicationId,
          candidateId: task.candidateId,
        });
        // Shadow records metrics but never surfaces a match. Auto has no A2
        // business action here; only explicit suggest mode can offer a click.
        if (setting.mode !== "suggest" || run.mode !== "suggest" || run.outcome !== "ok" || !run.output || !run.runId || !run.suggestionId) return [];
        const matches = run.output.matches.filter((match) => match.sameMeaning && match.confidence >= MIN_SUGGESTION_CONFIDENCE);
        return materializeSuggestions(matches, task, run.runId, run.suggestionId);
      })();
      inFlight.set(flightKey, flight);
      pending.push(flight.then((suggestions) => {
        if (suggestions.length) result.set(task.applicationId, suggestions);
      }).finally(() => { if (inFlight.get(flightKey) === flight) inFlight.delete(flightKey); }));
    }
    await Promise.all(pending);
  } catch {
    // The answer ticket list must remain usable if the new agent tables or
    // provider route are unavailable. Existing human answer flow is unchanged.
    return new Map();
  }
  return result;
}

function readStoredMatches(value: unknown, task: AnswerMatcherBatchTask, decidedIndexes: ReadonlySet<number>): AnswerMatcherOutput["matches"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const matches = (value as Record<string, unknown>).matches;
  if (!Array.isArray(matches) || matches.length > 20) return [];
  const output: AnswerMatcherOutput["matches"] = [];
  for (const encoded of matches) {
    if (typeof encoded !== "string") continue;
    const [indexText, factId, globalAnswerId, sameMeaningText, confidenceText, conversion, extra] = encoded.split("|");
    if (extra !== undefined) continue;
    if (!/^(0|[1-9]\d*)$/.test(indexText ?? "")) continue;
    const index = Number(indexText);
    const confidence = Number(confidenceText);
    const question = task.input.questions[index]?.question;
    if (!Number.isInteger(index) || index < 0 || index >= task.input.questions.length || decidedIndexes.has(index) ||
      !question || (sameMeaningText !== "1") || !Number.isFinite(confidence) || confidence < MIN_SUGGESTION_CONFIDENCE ||
      (factId && globalAnswerId) || (!factId && !globalAnswerId)) continue;
    const source = task.input.facts.find(f => f.id === factId);
    const duration = source ? matchedDuration(question, source, task.input.facts) : undefined;
    if (duration === null || conversion !== (duration ? `convert:${duration.convertedUnit}:${source?.revision}` : undefined)) continue;
    output.push({ question, factId: factId || null, globalAnswerId: globalAnswerId || null, ...duration,
      sameMeaning: true, confidence, reason: "Reused a saved answer match proposal." });
  }
  return output;
}

function materializeSuggestions(
  matches: readonly AnswerMatcherOutput["matches"][number][],
  task: AnswerMatcherBatchTask,
  runId: string,
  suggestionId: string,
): AnswerMatcherReuseSuggestion[] {
  const questions = new Map(task.input.questions.map((item) => [applicationQuestionKey(item.question), item]));
  const choices = new Map(task.choices.map((report) => [applicationQuestionKey(report.question), report]));
  const output: AnswerMatcherReuseSuggestion[] = [];
  for (const match of matches) {
    const question = questions.get(applicationQuestionKey(match.question));
    if (!question || !match.sameMeaning || match.confidence < MIN_SUGGESTION_CONFIDENCE) continue;
    const id = match.factId ?? match.globalAnswerId;
    if (!id || (match.factId && match.globalAnswerId)) continue;
    const answerSource = task.answerValues.get(id);
    if (!answerSource || answerSource.sourceType !== (match.factId ? "candidate_fact" : "global_answer")) continue;
    const duration = matchedDuration(question.question, answerSource, task.input.facts);
    if (duration === null || duration?.convertedValue !== match.convertedValue || duration?.convertedUnit !== match.convertedUnit) continue;
    const questionIndex = task.input.questions.findIndex(item => applicationQuestionKey(item.question) === applicationQuestionKey(question.question));
    if (questionIndex < 0) continue;
    const choiceReport = choices.get(applicationQuestionKey(question.question));
    let answer = answerSource.value;
    let valueKind = answerSource.valueKind;
    if (duration) {
      const fact = task.input.facts.find(f => f.id === match.factId);
      if (!fact || fact.question !== answerSource.question || fact.value !== answer || fact.valueKind !== valueKind) continue;
      answer = duration.convertedValue;
      valueKind = Number.isInteger(answer) ? "integer" : "decimal";
    }
    if (choiceReport) {
      const exact = exactReportedOption(choiceReport, formatApplicationFactValue(answer));
      if (!exact) continue;
      answer = exact;
      valueKind = "option";
    }
    output.push({
      question: question.question,
      answer,
      valueKind,
      sourceQuestion: answerSource.question,
      sourceType: answerSource.sourceType,
      confidence: match.confidence,
      runId,
      workerRunId: task.runId,
      questionIndex,
      sourceId: id,
      suggestionId,
    });
  }
  return output;
}
