import { execute, query, queryOne, sql } from "@/server/db/neon";
import { runAnswerMatcher } from "@/lib/ai/ai-apply-agents/answerMatcher";
import type { AnswerMatcherInput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { formatApplicationFactValue, normalizeApplicationQuestion, type ApplicationFactValue, type ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import { runAiApplyPostingScreener } from "./postingScreenerService";
import { canDraftQuestion, runAnswerDrafterAgent } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { planAnswerDrafts } from "./answerDraftPlan";
import { prepareAnswerRetrieval } from "./retrieveAnswerEvidence";
import { redactAnswerText } from "@/lib/ai/ai-apply-agents/answerPromptData";
import { getAiTicketQuestions } from "../aiApplyTicketAnswers";
import { BrowserWorkerQueueError, getBoundPreparationAnswers } from "../browserWorkerQueueService";
import type { PostingScreenFactKind } from "@/lib/ai/ai-apply-agents/postingScreener";
import { runAiApplyBlockerTriage } from "./blockerTriageService";
import { runQuestionNormaliser } from "./questionNormaliserService";
import { runRecoveryCoordinator } from "./recoveryCoordinatorService";
import { runAiApplyDestinationResolver } from "./destinationResolverService";
import { runFactRequestWriter } from "./factRequestWriterService";
import { proposeAiApplyReceiptMatch } from "./receiptMatcherService";
import { runFactReplyParser } from "./factReplyParserService";
import { runAiApplyReviewChecker } from "./reviewCheckerService";
import { reviewLabelKey } from "@/lib/ai/ai-apply-agents/reviewChecker";
import type { DestinationFetch } from "@/lib/ai/ai-apply-agents/destinationResolver";
import { TicketDeletedError, buildTicketContext, getCurrentWorkerResultQuestionDetails, getCurrentWorkerResultQuestionEntries } from "./ticketContext";
import { emitTicketEvent } from "./ticketEvents";
import { dispatchScope } from "./subscriptions";
import { isAiApplyAgentId, type AiApplyAgentId } from "./aiApplyAgentSettings";
import { answerChecksEnabled } from "./answerHandoff";
import { deliverAiApplyStaffNotices } from "../aiApplyStaffNotifications";

export const AI_APPLY_DISPATCH_BUDGET_PER_MINUTE = 12;
export const AI_APPLY_DISPATCH_MAX_BATCH = 4;
export const AI_APPLY_AGENT_MAX_CONCURRENCY = 2;
export const AI_APPLY_OUTBOX_LEASE_SECONDS = 120;
export const AI_APPLY_OUTBOX_RETRY_MINUTES = [1, 5, 30] as const;

export interface AiApplyOutboxItem {
  id: string;
  event_id: string;
  automation_id: string;
  attempts: number;
  application_id: string;
  candidate_id: string;
  request_id: string | null;
  stage: string;
  event_type: string;
  actor_type: string;
  payload: Record<string, unknown>;
  /** Shared deadline for a request-scoped check. Never persisted. */
  signal?: AbortSignal;
}

export interface AiApplyOutboxCompletion {
  eventType: string;
  payload: Record<string, unknown>;
}
export type AiApplyOutboxHandler = (item: AiApplyOutboxItem) => Promise<AiApplyOutboxCompletion>;

export interface AiApplyOutboxDispatchResult {
  claimed: number;
  done: number;
  skipped: number;
  retried: number;
  failed: number;
}

/** Registered only for event types with a complete redacted context contract. */
export const AI_APPLY_OUTBOX_HANDLERS: Partial<Record<AiApplyAgentId, AiApplyOutboxHandler>> = {
  ai_apply_posting_screener: handleTicketRouted,
  ai_apply_destination_resolver: handleTicketRoutedDestination,
  ai_apply_answer_matcher: handleAnswerMatcherWorkerResult,
  ai_apply_answer_drafter: handleAnswerDrafterAfterMatch,
  ai_apply_blocker_triage: handleBlockerTriageWorkerResult,
  ai_apply_recovery_coordinator: handleRecoveryWorkerResult,
  ai_apply_question_normaliser: handleQuestionNormaliser,
  ai_apply_fact_request_writer: handleCandidateQuestionRequested,
  ai_apply_receipt_matcher: handleEmailTriaged,
  ai_apply_fact_reply_parser: handleCandidateReplyIngested,
  ai_apply_review_checker: handleManualFinalReview,
};

/** Cron awaits all work. It also recovers interrupted request-scoped claims. */
export async function dispatchAiApplyOutbox(options: {
  handlers?: Partial<Record<AiApplyAgentId, AiApplyOutboxHandler>>;
  budget?: number;
} = {}): Promise<AiApplyOutboxDispatchResult> {
  const budget = clampBudget(options.budget ?? AI_APPLY_DISPATCH_BUDGET_PER_MINUTE);
  await recoverExpiredClaims();
  await skipDisabledOutboxRows();
  await skipSupersededOutboxRows();
  await skipHourlyCappedOutboxRows();
  const items = await claimDueRows(budget);
  const result = await processClaims(items, options.handlers ?? AI_APPLY_OUTBOX_HANDLERS);
  const tickets = items.filter(item => item.request_id && (item.automation_id === "ai_apply_answer_matcher" ||
    item.automation_id === "ai_apply_answer_drafter")).map(item => item.application_id);
  if (tickets.length) await deliverAiApplyStaffNotices({ applications: [...new Set(tickets)] });
  return result;
}

async function processClaims(items: AiApplyOutboxItem[], handlers: typeof AI_APPLY_OUTBOX_HANDLERS) {
  const result: AiApplyOutboxDispatchResult = { claimed: items.length, done: 0, skipped: 0, retried: 0, failed: 0 };
  await Promise.all(items.map(async (item) => {
    if (!isAiApplyAgentId(item.automation_id)) {
      await finishOutbox(item.id, "skipped", "unsupported_agent");
      result.skipped++;
      return;
    }
    const handler = handlers[item.automation_id];
    const expectedEvents = expectedEventTypes(item.automation_id);
    if (!handler || !expectedEvents.includes(item.event_type)) {
      await finishOutbox(item.id, "skipped", "handler_not_registered");
      result.skipped++;
      return;
    }
    try {
      const completion = await handler(item);
      await finishOutboxWithEvent(item, completion);
      result.done++;
    } catch (error) {
      if (error instanceof IncompleteHandlerInput) {
        await finishOutbox(item.id, "skipped", "handler_input_incomplete");
        result.skipped++;
        return;
      }
      if (error instanceof TicketDeletedError) {
        await finishOutbox(item.id, "skipped", "ticket_deleted");
        result.skipped++;
        return;
      }
      // The kind of failure only: a message could quote a ticket's own text.
      console.error("[AI Apply] Agent work failed.", item.automation_id, error instanceof Error ? error.name : "unknown");
      const state = await recordHandlerFailure(item.id, item.attempts);
      if (state === "failed") result.failed++;
      else result.retried++;
    }
  }));
  return result;
}

type AnswerTarget = { applicationId: string; requestId: string; agent: "ai_apply_answer_matcher" | "ai_apply_answer_drafter" };

/** Same transaction, budgets and handlers as cron, limited to one worker run.
 * The matcher completion atomically queues the dependent drafter. A cron
 * claim, disabled agent, or cap leaves ownership with the durable outbox.
 */
export async function dispatchAnswerChecks(applicationId: string, requestId: string, signal: AbortSignal) {
  for (const agent of ["ai_apply_answer_matcher", "ai_apply_answer_drafter"] as const) {
    if (signal.aborted || !await answerChecksEnabled()) return;
    const [item] = await claimDueRows(1, { applicationId, requestId, agent });
    if (!item) return;
    const result = await processClaims([{ ...item, signal }], AI_APPLY_OUTBOX_HANDLERS);
    if (!result.done) return;
  }
}

function expectedEventTypes(automationId: AiApplyAgentId): string[] {
  switch (automationId) {
    case "ai_apply_posting_screener":
    case "ai_apply_destination_resolver": return ["ticket_routed"];
    case "ai_apply_answer_drafter": return ["agent_answer_matched"];
    case "ai_apply_receipt_matcher": return ["email_triaged"];
    case "ai_apply_fact_request_writer": return ["candidate_question_requested"];
    case "ai_apply_fact_reply_parser": return ["candidate_reply_ingested"];
    case "ai_apply_review_checker":
    case "ai_apply_question_normaliser":
    case "ai_apply_recovery_coordinator":
    case "ai_apply_answer_matcher":
    case "ai_apply_blocker_triage": return ["worker_result_stored"];
    default: return [];
  }
}

/** Atomic claim: one global advisory lock serializes minute-budget checks and claims. */
export async function claimDueRows(budget: number, target?: AnswerTarget): Promise<AiApplyOutboxItem[]> {
  return query<AiApplyOutboxItem>(
    `WITH dispatch_lock AS MATERIALIZED (
       SELECT pg_try_advisory_xact_lock(hashtext('ai_apply_outbox_dispatch')) AS acquired
     ), current_minute AS MATERIALIZED (
       SELECT count(*)::int AS claimed
         FROM ai_apply_outbox o, dispatch_lock l
        WHERE l.acquired = true
          AND o.updated_at >= date_trunc('minute', now())
          AND o.attempts > 0
     ), running_by_agent AS MATERIALIZED (
       SELECT automation_id, count(*)::int AS running_count
         FROM ai_apply_outbox
        WHERE status = 'running' AND locked_until > now()
        GROUP BY automation_id
     ), runs_by_agent AS MATERIALIZED (
       SELECT automation_id, count(*)::int AS hourly_count
         FROM ai_apply_agent_runs
        WHERE created_at >= now() - interval '1 hour'
        GROUP BY automation_id
     ), ranked AS MATERIALIZED (
       SELECT o.id, o.automation_id, o.created_at,
              coalesce(r.running_count, 0) AS running_count,
              coalesce(h.hourly_count, 0) AS hourly_count,
              s.max_calls_per_hour,
              -- Newest first: after an outage, tickets people are working on
              -- now must not wait behind the backlog.
              row_number() OVER (PARTITION BY o.automation_id ORDER BY o.created_at DESC, o.id) AS agent_rank
         FROM ai_apply_outbox o
         JOIN ai_apply_ticket_events e ON e.id = o.event_id
         JOIN ai_apply_agent_settings s ON s.automation_id = o.automation_id
         LEFT JOIN running_by_agent r ON r.automation_id = o.automation_id
         LEFT JOIN runs_by_agent h ON h.automation_id = o.automation_id
         CROSS JOIN dispatch_lock l
         CROSS JOIN current_minute m
        WHERE l.acquired = true
          AND s.mode <> 'off'
          AND ($5::text[] IS NULL OR o.automation_id = ANY($5::text[]))
          AND o.status = 'pending'
          AND o.next_attempt_at <= now()
          ${target ? `AND o.automation_id=$6::text AND e.application_id=$7::uuid AND e.request_id=$8::text
            AND o.attempts=0` : ""}
     ), eligible AS MATERIALIZED (
       SELECT o.id
         FROM ranked r
         JOIN ai_apply_outbox o ON o.id = r.id
        WHERE r.agent_rank <= LEAST($2 - r.running_count, r.max_calls_per_hour - r.hourly_count)
     ), globally_ranked AS MATERIALIZED (
       SELECT o.id,
              row_number() OVER (ORDER BY o.created_at DESC, o.id) AS dispatch_rank
         FROM eligible e
         JOIN ai_apply_outbox o ON o.id = e.id
     ), due AS MATERIALIZED (
       SELECT o.id
         FROM globally_ranked g
         JOIN ai_apply_outbox o ON o.id = g.id
         CROSS JOIN current_minute m
        WHERE g.dispatch_rank <= GREATEST(0, LEAST($1, $3 - m.claimed))
        ORDER BY o.created_at DESC, o.id
        FOR UPDATE OF o SKIP LOCKED
     )
     UPDATE ai_apply_outbox o
        SET status = 'running', attempts = o.attempts + 1,
            locked_until = now() + ($4::text || ' seconds')::interval,
            updated_at = now()
       FROM due d, ai_apply_ticket_events e
      WHERE o.id = d.id AND e.id = o.event_id
     RETURNING o.id, o.event_id, o.automation_id, o.attempts,
               e.application_id, e.candidate_id, e.request_id, e.stage,
               e.event_type, e.actor_type, e.payload`,
    [budget, AI_APPLY_AGENT_MAX_CONCURRENCY, AI_APPLY_DISPATCH_BUDGET_PER_MINUTE, AI_APPLY_OUTBOX_LEASE_SECONDS, dispatchScope(),
      ...(target ? [target.agent, target.applicationId, target.requestId] : [])],
  );
}

async function skipDisabledOutboxRows(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox o
        SET status = 'skipped', last_error_code = 'agent_mode_off',
            locked_until = NULL, updated_at = now()
      WHERE o.status = 'pending' AND o.next_attempt_at <= now()
        AND ($1::text[] IS NULL OR o.automation_id = ANY($1::text[]))
        AND NOT EXISTS (SELECT 1 FROM ai_apply_agent_settings s
                         WHERE s.automation_id = o.automation_id AND s.mode <> 'off')`,
    [dispatchScope()],
  );
}

async function recoverExpiredClaims(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox
        SET status = CASE WHEN attempts >= $1 THEN 'failed' ELSE 'pending' END,
            last_error_code = 'dispatch_lease_expired',
            next_attempt_at = CASE
              WHEN attempts <= 0 THEN now()
              WHEN attempts <= $2 THEN now() + ((CASE attempts WHEN 1 THEN 1 WHEN 2 THEN 5 ELSE 30 END)::text || ' minutes')::interval
              ELSE now()
            END,
            locked_until = NULL, updated_at = now()
      WHERE status = 'running' AND locked_until <= now()
        AND ($3::text[] IS NULL OR automation_id = ANY($3::text[]))`,
    [AI_APPLY_OUTBOX_RETRY_MINUTES.length + 1, AI_APPLY_OUTBOX_RETRY_MINUTES.length, dispatchScope()],
  );
}

/** Agents that read only the ticket's current state. Agents whose events each
 * carry their own question, reply or email never belong here. */
const LATEST_EVENT_AGENTS: readonly AiApplyAgentId[] = [
  "ai_apply_posting_screener", "ai_apply_destination_resolver", "ai_apply_answer_matcher", "ai_apply_answer_drafter",
  "ai_apply_blocker_triage", "ai_apply_review_checker", "ai_apply_recovery_coordinator", "ai_apply_question_normaliser",
];

/** A newer event of the same kind on the same ticket replaces a waiting one. */
async function skipSupersededOutboxRows(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox o
        SET status = 'skipped', last_error_code = 'superseded',
            locked_until = NULL, updated_at = now()
      FROM ai_apply_ticket_events e
      WHERE e.id = o.event_id AND o.status = 'pending'
        AND o.automation_id = ANY($1::text[])
        AND ($2::text[] IS NULL OR o.automation_id = ANY($2::text[]))
        AND EXISTS (
          SELECT 1 FROM ai_apply_ticket_events newer
            JOIN ai_apply_outbox replacement ON replacement.event_id = newer.id AND replacement.automation_id = o.automation_id
           WHERE newer.application_id = e.application_id AND newer.event_type = e.event_type
             AND (newer.created_at, newer.id) > (e.created_at, e.id))`,
    [LATEST_EVENT_AGENTS, dispatchScope()],
  );
}

/** Over the cap, fresh work waits for the next hour. Only older work is dropped.
 * An employer link lookup is asked for once per ticket and does not go stale, so it always waits. */
async function skipHourlyCappedOutboxRows(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox o
        SET status = 'skipped', last_error_code = 'agent_hourly_cap',
            locked_until = NULL, updated_at = now()
      FROM ai_apply_agent_settings setting
      WHERE setting.automation_id = o.automation_id
        AND ($1::text[] IS NULL OR o.automation_id = ANY($1::text[]))
        AND o.automation_id <> 'ai_apply_destination_resolver'
        AND o.status = 'pending' AND o.next_attempt_at <= now()
        AND o.created_at < now() - interval '2 hours'
        AND (SELECT count(*) FROM ai_apply_agent_runs r
              WHERE r.automation_id = o.automation_id
                AND r.created_at >= now() - interval '1 hour') >= setting.max_calls_per_hour`,
    [dispatchScope()],
  );
}

async function finishOutbox(id: string, status: "done" | "skipped", code: string | null): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox
        SET status = $2, last_error_code = $3, locked_until = NULL, updated_at = now()
      WHERE id = $1 AND status = 'running'`,
    [id, status, code],
  );
}

async function finishOutboxWithEvent(item: AiApplyOutboxItem, completion: AiApplyOutboxCompletion): Promise<void> {
  await sql().transaction((tx) => [
    emitTicketEvent(tx, {
      applicationId: item.application_id,
      candidateId: item.candidate_id,
      requestId: item.request_id,
      stage: item.stage,
      eventType: completion.eventType,
      actorType: "agent",
      automationId: item.automation_id,
      payload: completion.payload,
    }),
    tx.query(
      `UPDATE ai_apply_outbox
          SET status = 'done', last_error_code = NULL, locked_until = NULL, updated_at = now()
        WHERE id = $1 AND status = 'running'`, [item.id]),
  ]);
}

class IncompleteHandlerInput extends Error {}

async function handleTicketRouted(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const context = await buildTicketContext(item.application_id, ["job", "candidateFacts"]);
  if (context.candidateId !== item.candidate_id || !context.job?.company) {
    throw new IncompleteHandlerInput("Pinned ticket context is incomplete.");
  }
  const approvedFacts = (context.candidateFacts ?? []).flatMap((fact) => {
    if (!isFactValue(fact.value)) return [];
    const question = fact.question.toLowerCase();
    const kind: PostingScreenFactKind | null = /sponsor|visa/.test(question) ? "sponsorship" : /work authorization|authori[sz]ed to work/.test(question) ? "work_authorization" :
      /location|commute/.test(question) ? "location" : /relocat/.test(question) ? "relocation" : /clearance/.test(question) ? "clearance" :
      /\blicen[sc]e|certification/.test(question) ? "license" : /graduat|currently (?:a student|enrolled)|student status/.test(question) ? "education" : null;
    return kind ? [{ id: fact.id, kind, question: fact.question, value: formatApplicationFactValue(fact.value) }] : [];
  });
  const run = await runAiApplyPostingScreener({
    postingText: context.job.postingExcerpt,
    job: { title: context.job.title, company: context.job.company, location: context.job.location },
    approvedFacts,
    referencesRequired: false,
    recentSameCompanyApplications: [],
  }, { applicationId: item.application_id }, item.candidate_id);
  if (run.outcome === "route_error") throw new Error("Posting screener provider route failed.");
  return { eventType: "agent_posting_screened", payload: {
    outcome: run.outcome, verdict: run.output?.verdict ?? "unavailable",
    reasonCount: run.output?.reasons.length ?? 0, unverifiedHold: run.output?.unverifiedHold === true,
  } };
}

async function handleTicketRoutedDestination(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const context = await buildTicketContext(item.application_id, ["job"]);
  const job = context.job;
  if (context.candidateId !== item.candidate_id || !job?.applyUrl) {
    throw new IncompleteHandlerInput("Pinned destination source is unavailable.");
  }
  let employerDomain: string[] = [];
  try { if (job.companyWebsite) employerDomain = [new URL(job.companyWebsite).hostname.toLowerCase()]; } catch { /* no approved employer domain */ }
  const result = await runAiApplyDestinationResolver({
    sourceUrl: job.applyUrl,
    redirectChain: [],
    pageHtml: job.postingHtml,
    approvedEmployerDomains: employerDomain,
  }, { applicationId: item.application_id, candidateId: item.candidate_id },
  process.env.AI_PROVIDER === "mock" ? { fetchImpl: async () => new Response(
    '<a href="https://boards.greenhouse.io/synthetic/jobs/1">Apply now</a>',
    { status: 200, headers: { "content-type": "text/html" } },
  ) } satisfies { fetchImpl: DestinationFetch } : {});
  return { eventType: "agent_destination_resolved", payload: {
    outcome: result.outcome, status: result.selected ? "resolved" : "unresolved",
    method: result.selected?.method ?? "none", atsFamily: result.selected?.atsFamily ?? "unknown",
  } };
}

// Resolve against the current pending ticket, never a list of labels supplied
// by the model or another attempt. Keep raw indices stable across filtering.
async function pendingAgentQuestions(item: AiApplyOutboxItem) {
  if (!item.request_id) throw new IncompleteHandlerInput("Worker request is missing.");
  const data = await getAiTicketQuestions(item.application_id);
  if (data.candidateId !== item.candidate_id || data.runId !== item.request_id ||
      !data.questionIndices || data.questionIndices.length !== data.questions.length) {
    throw new IncompleteHandlerInput("Answer request is no longer current.");
  }
  const entries = data.questions.flatMap((question, index) => {
    const report = data.missingQuestionChoices?.find(entry => entry.question === question);
    if (report?.ambiguousChoices?.length || redactAnswerText(question) !== question ||
        report?.choices.some(choice => redactAnswerText(choice) !== choice)) return [];
    return [{ question, rawIndex: data.questionIndices![index], options: report?.choices ?? [], candidateOnly: data.candidateOnly === true }];
  });
  if (!entries.length) throw new IncompleteHandlerInput("No current unambiguous question.");
  return entries;
}

async function matchWorkerPage(
  item: AiApplyOutboxItem, questions: Awaited<ReturnType<typeof pendingAgentQuestions>>, signal: AbortSignal,
) {
  signal.throwIfAborted();
  const personalOnly = questions.some(entry => entry.candidateOnly);
  const context = await buildTicketContext(item.application_id, personalOnly ? ["candidateFacts"] : ["candidateFacts", "globalAnswers"],
    questions.map(entry => entry.question));
  if (context.candidateId !== item.candidate_id) throw new IncompleteHandlerInput("Event candidate does not match application.");
  const input: AnswerMatcherInput = {
    questions: questions.map(({ question, options }) => ({ question, ...(options.length ? { options } : {}) })),
    facts: (context.candidateFacts ?? []).flatMap((fact) =>
      isFactValue(fact.value) && isFactKind(fact.valueKind)
        ? [{ id: fact.id, question: fact.question, revision: fact.revision, valueKind: fact.valueKind, value: fact.value }]
        : []),
    globalAnswers: (personalOnly ? [] : context.globalAnswers ?? []).flatMap((answer) =>
      isFactValue(answer.value) && isFactKind(answer.valueKind)
        ? [{ id: answer.id, question: answer.question, revision: answer.revision, valueKind: answer.valueKind }]
        : []),
  };
  signal.throwIfAborted();
  const run = await runAnswerMatcher(input, { applicationId: item.application_id, candidateId: item.candidate_id,
    signal });
  if (run.outcome === "route_error") throw new Error("Answer matcher provider route failed.");
  // Schema validation allows reordering. Match by normalized question instead
  // of accidentally treating an output position as a worker result index.
  const byLabel = new Map(questions.map(entry => [normalizeApplicationQuestion(entry.question), entry.rawIndex]));
  const unmatchedIndexes = run.output?.matches.flatMap(match => {
    const index = byLabel.get(normalizeApplicationQuestion(match.question));
    return match.sameMeaning || index === undefined ? [] : [index];
  }) ?? [];
  return { outcome: run.outcome, unmatchedIndexes,
    matchedCount: run.output?.matches.filter((match) => match.sameMeaning).length ?? 0,
    confidence: run.output?.matches.length ? Math.min(...run.output.matches.map((match) => match.confidence)) : 0,
  };
}

async function handleAnswerMatcherWorkerResult(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  // A worker can report 50 questions. The matcher accepts at most 20, so
  // rank references for each page independently under one outbox deadline.
  const signal = item.signal ?? AbortSignal.timeout(95_000);
  const questions = (await pendingAgentQuestions(item)).slice(0, 50);
  const pages: Awaited<ReturnType<typeof matchWorkerPage>>[] = [];
  for (let offset = 0; offset < questions.length; offset += 20) {
    const page = await matchWorkerPage(item, questions.slice(offset, offset + 20), signal);
    pages.push(page);
    if (page.outcome !== "ok") break;
  }
  const outcome = pages[pages.length - 1].outcome;
  const unmatched = new Set(pages.flatMap(page => page.unmatchedIndexes));
  // Events hold at most 20 entries. Give draftable questions priority when
  // the worker reported a longer list. The AE always sees the full report.
  const unmatchedIndexes = unmatched.size <= 20 ? [...unmatched] : questions
    .filter(entry => unmatched.has(entry.rawIndex) && canDraftQuestion(entry.question))
    .slice(0, 20).map(entry => entry.rawIndex);
  return { eventType: "agent_answer_matched", payload: {
    outcome, matchAttempt: item.attempts, questionCount: questions.length,
    matchedCount: pages.reduce((n, page) => n + page.matchedCount, 0),
    indexBasis: "worker_result", unmatchedIndexes: outcome === "ok" ? unmatchedIndexes : [],
    confidence: Math.min(...pages.map(page => page.confidence)),
  } };
}

async function handleAnswerDrafterAfterMatch(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  // Share one deadline across up to ten drafts, retries and independent checks.
  // Leave time within the outbox lease to record the last result and finish.
  const signal = item.signal ?? AbortSignal.timeout(95_000);
  const payload = objectPayload(item.payload);
  if (!item.request_id || payload.outcome !== "ok" || payload.indexBasis !== "worker_result")
    throw new IncompleteHandlerInput("Answer matcher did not produce a bound result.");
  const unmatchedIndexes = new Set(numberArray(payload.unmatchedIndexes, 20));
  if (!unmatchedIndexes.size) throw new IncompleteHandlerInput("Answer matcher found no unanswered questions.");
  const questions = (await pendingAgentQuestions(item))
    .filter(entry => unmatchedIndexes.has(entry.rawIndex) && canDraftQuestion(entry.question));
  if (!questions.length) throw new IncompleteHandlerInput("No current draftable questions.");
  const context = await buildTicketContext(item.application_id, []);
  if (context.candidateId !== item.candidate_id || !context.jobId)
    throw new IncompleteHandlerInput("Event candidate does not match application.");
  const snapshot = await getBoundPreparationAnswers(item.request_id, item.application_id, item.candidate_id,
    context.jobId, "needs_human").catch(error => {
      if (error instanceof BrowserWorkerQueueError && error.status === 409)
        throw new IncompleteHandlerInput("The preparation attempt is stale.");
      throw error;
    });
  const reserved = new Set([
    ...Object.keys(snapshot.answers),
    ...snapshot.blocked.map(entry => entry.question),
  ].map(normalizeApplicationQuestion));
  const stillUnmatched = questions.filter(entry => !reserved.has(normalizeApplicationQuestion(entry.question)));
  if (!stillUnmatched.length) throw new IncompleteHandlerInput("No unresolved unreserved question.");
  const retrieve = await prepareAnswerRetrieval(item.candidate_id, snapshot);
  const plan = await planAnswerDrafts(item.candidate_id);
  // Draft first what unblocks the most tickets. The sort keeps form order among equals.
  const waiting = (question: string) => plan.waiting.get(normalizeApplicationQuestion(question)) ?? 0;
  const queue = [...stillUnmatched].sort((a, b) => waiting(b.question) - waiting(a.question));
  let attempts = 0;
  let drafts = 0;
  let routeFailed = false;
  const draftNext = async () => {
    for (let next; !signal.aborted && !routeFailed && attempts < plan.attempts && (next = queue.shift());) {
      const { question, rawIndex, options } = next;
      const evidence = retrieve(question);
      if (!evidence.approvedFacts.length && !evidence.submissionHistory.length && !evidence.resumeSummary) continue;
      attempts++;
      const run = await runAnswerDrafterAgent({
        question, options, ...evidence,
      }, { candidateId: item.candidate_id, applicationId: item.application_id,
        requestId: item.request_id!, questionIndex: rawIndex, signal });
      if (run.outcome === "route_error") {
        if (!signal.aborted) routeFailed = true;
        return;
      }
      if (run.suggestionId && run.output && !run.output.needsCandidate) drafts++;
    }
  };
  // Two at a time, so ten drafts fit inside the one deadline.
  await Promise.all([draftNext(), draftNext()]);
  // A retry is only worth repeating the calls when this attempt produced nothing.
  if (routeFailed && !drafts) throw new Error("Answer drafter provider route failed.");
  return { eventType: "agent_answer_drafted", payload: { outcome: drafts ? "suggested" : "no_draft", draftCount: drafts } };
}

function numberArray(value: unknown, count: number): number[] {
  return Array.isArray(value) ? value.slice(0, count).filter((item): item is number =>
    typeof item === "number" && Number.isSafeInteger(item) && item >= 0 && item <= 1000) : [];
}

async function handleQuestionNormaliser(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  if (!item.request_id) throw new IncompleteHandlerInput("Missing bound worker result.");
  const run = await runQuestionNormaliser({ requestId: item.request_id, applicationId: item.application_id,
    candidateId: item.candidate_id });
  if (run?.outcome === "route_error") throw new Error("Question normaliser route failed.");
  return { eventType: "agent_questions_normalised", payload: { outcome: run?.outcome ?? "nothing_to_check" } };
}

async function handleRecoveryWorkerResult(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const payload = objectPayload(item.payload);
  const reason = safeCode(payload.reasonCode);
  const status = safeCode(payload.resultStatus);
  if (item.actor_type !== "worker" || item.stage !== "worker" || !item.request_id || !reason || !status)
    throw new IncompleteHandlerInput("Missing bound recovery result.");
  const run = await runRecoveryCoordinator({ applicationId:item.application_id, candidateId:item.candidate_id,
    requestId:item.request_id, status, reason });
  if (!run) throw new IncompleteHandlerInput("No current technical stop for recovery.");
  if (run.outcome === "route_error") throw new Error("Recovery coordinator route failed.");
  return { eventType:"agent_recovery_planned", payload:{
    outcome:run.outcome, step:run.output?.step ?? "unavailable", confidence:run.output?.confidence ?? 0,
  } };
}

async function handleBlockerTriageWorkerResult(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const payload = objectPayload(item.payload);
  if (payload.resultStatus !== "needs_human" && payload.resultStatus !== "failed") {
    throw new IncompleteHandlerInput("Worker result is not a human blocker.");
  }
  const reasonCode = safeCode(payload.reasonCode);
  if (!reasonCode) throw new IncompleteHandlerInput("No stable blocker reason code on worker result event.");
  const portalHost = safeHost(payload.portalHost);
  const stepIndex = typeof payload.stepIndex === "number" && Number.isSafeInteger(payload.stepIndex) && payload.stepIndex >= 0
    ? Math.min(payload.stepIndex, 1000) : null;
  const pageModel = {
    headings: stringArray(payload.headings, 20, 240),
    labels: stringArray(payload.labels, 80, 240),
    buttons: stringArray(payload.buttons, 40, 240),
    errors: stringArray(payload.errors, 20, 300),
  };
  const run = await runAiApplyBlockerTriage({
    reasonCode,
    atsFamily: safeCode(payload.atsFamily),
    portalOrigin: portalHost ? `https://${portalHost}` : null,
    stepIndex,
    pageModel,
    reasonMessage: reasonCode.replace(/[_-]+/g, " "),
  }, { applicationId: item.application_id }, item.candidate_id);
  if (run.outcome === "route_error") throw new Error("Blocker triage provider route failed.");
  return { eventType: "agent_blocker_triage_completed", payload: {
    outcome: run.outcome, lane: run.output?.lane ?? "unavailable", confidence: run.output?.confidence ?? 0,
  } };
}

async function handleCandidateQuestionRequested(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const questionIndex = objectPayload(item.payload).questionIndex;
  if (!Number.isSafeInteger(questionIndex) || (questionIndex as number) < 0) {
    throw new IncompleteHandlerInput("No selected question index on the AE request.");
  }
  const questions = await getCurrentWorkerResultQuestionEntries({ requestId: item.request_id,
    applicationId: item.application_id, candidateId: item.candidate_id });
  const detail = await getCurrentWorkerResultQuestionDetails({ requestId: item.request_id,
    applicationId: item.application_id,candidateId: item.candidate_id,questionIndex: questionIndex as number });
  const question = detail?.question ?? questions.find(entry => entry.rawIndex === questionIndex)?.question;
  if (!question) throw new IncompleteHandlerInput("Selected question is no longer present in the bound worker result.");
  const identity = await queryOne<{ candidateName: string }>(
    `SELECT c.name AS "candidateName" FROM applications a JOIN candidates c ON c.id=a.candidate_id
      WHERE a.id=$1::uuid AND a.candidate_id=$2::uuid LIMIT 1`, [item.application_id, item.candidate_id]);
  const firstName = identity?.candidateName?.trim().split(/\s+/)[0];
  if (!firstName || !/^[\p{L}][\p{L}'’-]*$/u.test(firstName)) throw new IncompleteHandlerInput("Candidate name is not safe for a draft.");
  const run = await runFactRequestWriter({ candidateFirstName: firstName, agencySenderName: "Skarion",
    questions: [{ questionKey: `worker-question-${questionIndex}`, displayQuestion: question,
      ...(detail?.options.length ? { options: detail.options } : {}) }] },
  { applicationId: item.application_id, candidateId: item.candidate_id,
    requestId: item.request_id, questionIndex: questionIndex as number });
  if (run.outcome === "route_error") throw new Error("Question writer provider route failed.");
  return { eventType: "agent_candidate_question_drafted", payload: {
    outcome: run.outcome, questionIndex: questionIndex as number,
  } };
}

async function handleEmailTriaged(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  if (objectPayload(item.payload).classification !== "application_confirmation" || !item.request_id) {
    throw new IncompleteHandlerInput("Event is not a verified application confirmation.");
  }
  const message = await queryOne<{ sender: string | null; subject: string | null; body: string | null; receivedAt: string }>(
    `SELECT from_email AS sender, subject, body_text AS body, sent_at::text AS "receivedAt"
       FROM email_communications WHERE id=$1::uuid AND candidate_id=$2::uuid AND ai_category='application_confirmation'
         AND ai_matched_application_id=$3::uuid LIMIT 1`, [item.request_id, item.candidate_id, item.application_id]);
  if (!message) throw new IncompleteHandlerInput("Bound confirmation email is unavailable.");
  const applications = await query<{ applicationId: string; company: string; jobTitle: string; portalOrigin: string;
    companyWebsite: string | null; reviewReachedAt: string; applyClickedAt: string | null }>(
    `SELECT a.id::text AS "applicationId", j.company, j.title AS "jobTitle", j.company_website AS "companyWebsite",
            COALESCE(j.apply_url,j.source_url) AS "portalOrigin", q.completed_at::text AS "reviewReachedAt", NULL::text AS "applyClickedAt"
       FROM applications a JOIN jobs j ON j.id=a.job_id
       JOIN browser_worker_queue_jobs q ON q.application_id=a.id AND q.candidate_id=a.candidate_id
      WHERE a.candidate_id=$1::uuid AND q.status='prepared'
        AND q.result @> '{"status":"prepared","reason":"final_review_ready"}'::jsonb
        AND COALESCE(a.application_stage,a.ae_stage) IN ('ready_for_application','in_progress','stacked','applied','submission_unknown')
      ORDER BY q.completed_at DESC NULLS LAST LIMIT 5`, [item.candidate_id]);
  const senderDomain = message.sender?.split("@").at(-1)?.toLowerCase() ?? "unknown";
  const boundApplications = applications.map(application => ({
    ...application,
    approvedSenderDomains: approvedReceiptSenderDomains(application.portalOrigin, application.companyWebsite),
  }));
  const run = await proposeAiApplyReceiptMatch({ senderDomain, subject: message.subject ?? "", bodyText: message.body ?? "",
    receivedAt: message.receivedAt, applications: boundApplications },
  { candidateId: item.candidate_id, applicationId: item.application_id });
  if (run.outcome === "route_error") throw new Error("Receipt matcher provider route failed.");
  return { eventType: "agent_receipt_matched", payload: { outcome: run.outcome,
    matched: run.output?.applicationId !== null && run.output?.applicationId !== undefined,
    evidenceCount: run.output?.evidence.length ?? 0 } };
}

async function handleCandidateReplyIngested(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const payload = objectPayload(item.payload);
  const questionRequestId = typeof payload.questionRequestId === "string" ? payload.questionRequestId : "";
  const indices = numberArray(payload.questionIndices, 20);
  if (!item.request_id || !questionRequestId || !indices.length || payload.threadMatchedBySystem !== true ||
      payload.candidateMatchedBySystem !== true) throw new IncompleteHandlerInput("Candidate reply is missing its trusted thread binding.");
  const message = await queryOne<{ body: string; sender: string; email: string; threadId: string }>(
    `SELECT e.body_text AS body,e.from_email AS sender,c.email,e.gmail_thread_id AS "threadId"
       FROM email_communications e JOIN candidates c ON c.id=e.candidate_id
       JOIN ai_apply_candidate_question_threads t ON t.candidate_id=e.candidate_id AND
         t.gmail_thread_id=e.gmail_thread_id AND t.email_communication_id=e.id
      WHERE e.id=$1::uuid AND e.candidate_id=$2::uuid AND e.direction='inbound'
        AND lower(e.from_email)=lower(c.email) AND t.active=true AND t.application_id=$3::uuid
        AND t.request_id=$4::uuid AND t.question_index=ANY($5::smallint[])`,
    [item.request_id, item.candidate_id, item.application_id, questionRequestId, [...new Set(indices)]]);
  if (!message || message.sender.toLowerCase() !== message.email.toLowerCase()) {
    throw new IncompleteHandlerInput("Inbound reply does not match the bound candidate and thread.");
  }
  const request = await queryOne<{ result: Record<string, unknown> }>(
    `SELECT result FROM browser_worker_queue_jobs WHERE id=$1::uuid AND application_id=$2::uuid AND candidate_id=$3::uuid LIMIT 1`,
    [questionRequestId, item.application_id, item.candidate_id]);
  const labels = await getCurrentWorkerResultQuestionEntries({ requestId: questionRequestId,
    applicationId: item.application_id, candidateId: item.candidate_id });
  if (!labels.length) throw new IncompleteHandlerInput("Bound candidate question request is no longer the current eligible worker attempt.");
  // Keep this read as an independent event binding check; the immutable result must
  // still exist for the request even if a later worker attempt started meanwhile.
  if (!request) throw new IncompleteHandlerInput("Bound candidate question request is unavailable.");
  const uniqueIndices = [...new Set(indices)];
  const detailEntries = await Promise.all(uniqueIndices.map(async index => [index,
    await getCurrentWorkerResultQuestionDetails({ requestId: questionRequestId,
      applicationId: item.application_id,candidateId: item.candidate_id,questionIndex:index })] as const));
  const details = new Map(detailEntries);
  const questions = uniqueIndices.flatMap(index => {
    const label = labels.find(entry => entry.rawIndex === index)?.question;
    if (typeof label !== "string" || !label.trim()) return [];
    const detail = details.get(index);
    const options = detail?.options ?? [];
    return [{ questionKey: `worker-question-${index}`, valueKind: detail?.valueKind ?? (options.length ? "option" as const : "text" as const),
      displayQuestion: label, ...(options.length ? { options } : {}) }];
  });
  if (!questions.length) throw new IncompleteHandlerInput("Bound candidate questions are unavailable.");
  const run = await runFactReplyParser({ threadMatchedBySystem: true, candidateMatchedBySystem: true,
    replyText: message.body ?? "", questions }, { applicationId: item.application_id, candidateId: item.candidate_id,
      requestId: questionRequestId, emailCommunicationId: item.request_id,
      questionIndices: [...new Set(indices)].sort((a, b) => a - b) });
  if (run.outcome === "route_error") throw new Error("Candidate reply parser provider route failed.");
  return { eventType: "agent_candidate_reply_parsed", payload: { outcome: run.outcome,
    answerCount: run.output?.answers.length ?? 0, unansweredCount: run.output?.unanswered.length ?? 0 } };
}

async function handleManualFinalReview(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const payload = objectPayload(item.payload);
  if (payload.finalReviewReady !== true || payload.resultStatus !== "prepared" ||
      payload.reasonCode !== "final_review_ready" || payload.manualReview !== true || !item.request_id) {
    throw new IncompleteHandlerInput("Worker result is not a manual final Review.");
  }
  const stored = await queryOne<{ result: Record<string, unknown> | null; jobId: string; jobTitle: string; company: string;
    pdfFilename: string; pdfHash: string; atsPreparation: boolean }>(
    `SELECT q.result, q.job_id::text AS "jobId", j.title AS "jobTitle", j.company,
            (q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'portal' <> 'linkedin') AS "atsPreparation",
            x.file_name AS "pdfFilename", q.content_sha256 AS "pdfHash"
       FROM browser_worker_queue_jobs q
       JOIN applications a ON a.id=q.application_id AND a.candidate_id=q.candidate_id AND a.job_id=q.job_id
       JOIN jobs j ON j.id=q.job_id
       JOIN application_resume_versions v ON v.id=q.resume_version_id AND v.candidate_id=q.candidate_id
         AND (v.application_id IS NULL OR v.application_id=q.application_id)
         AND (v.job_id IS NULL OR v.job_id=q.job_id) AND v.status='approved'
         AND q.resume_revision=encode(sha256(convert_to(
           (to_jsonb(v)-ARRAY['updated_at','pdf_refresh_state','pdf_refresh_error'])::text,'UTF8')), 'hex')
       JOIN application_resume_exports x ON x.id=q.export_id AND x.application_id=q.application_id
         AND x.resume_version_id=v.id AND x.status='created' AND x.export_type='pdf'
         AND x.content_sha256=q.content_sha256 AND x.file_size_bytes=q.byte_length
      WHERE q.id=$1::uuid AND q.application_id=$2::uuid AND q.candidate_id=$3::uuid
        AND q.queue_lane='ai_apply' AND q.status='prepared'
        AND q.id = (SELECT latest.id FROM browser_worker_queue_jobs latest
          WHERE latest.application_id = q.application_id ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1)
        AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
        AND q.content_sha256 ~ '^[a-f0-9]{64}$' AND NULLIF(BTRIM(x.file_name),'') IS NOT NULL
        AND q.job_version=encode(sha256(convert_to(jsonb_build_array(
          'talentos.ai-posting.v1',j.id,BTRIM(j.company),j.title,j.is_active,q.job_url)::text,'UTF8')), 'hex')
      LIMIT 1`, [item.request_id, item.application_id, item.candidate_id]);
  const reviewSnapshot = Array.isArray(stored?.result?.reviewSnapshot) ? stored.result.reviewSnapshot : [];
  if (!stored || !reviewSnapshot.length) throw new IncompleteHandlerInput("Trusted manual Review fields are unavailable.");
  const fields = reviewSnapshot.flatMap((field) => {
    if (!field || typeof field !== "object" || Array.isArray(field)) return [];
    const value = field as Record<string, unknown>;
    return Object.keys(value).every(key => key === "label" || key === "displayedValue") &&
      typeof value.label === "string" && value.label.length > 0 && value.label.length <= 160 &&
      typeof value.displayedValue === "string" && value.displayedValue.length <= 500
      ? [{ label: value.label, displayedValue: value.displayedValue }] : [];
  });
  if (!fields.length || fields.length !== reviewSnapshot.length || fields.length > 80 ||
      typeof stored.jobTitle !== "string" || !stored.jobTitle.trim() || stored.jobTitle.length > 500 ||
      typeof stored.company !== "string" || !stored.company.trim() || stored.company.length > 500 ||
      typeof stored.pdfFilename !== "string" || !stored.pdfFilename.trim() || stored.pdfFilename.length > 255 ||
      !/^[a-f0-9]{64}$/.test(stored.pdfHash)) {
    throw new IncompleteHandlerInput("Manual Review packet or approved PDF pin is malformed.");
  }
  const bound = stored.atsPreparation
    ? await boundReviewFacts(item.request_id, item.application_id, item.candidate_id, stored.jobId, fields) : null;
  const approvedFacts = bound?.facts ?? await legacyReviewFacts(item.candidate_id, stored.jobId);
  const run = await runAiApplyReviewChecker({
    reviewPage: { fields },
    approvedPacket: { jobTitle: stored.jobTitle, company: stored.company, pinnedPdfFilename: stored.pdfFilename,
      pinnedPdfHashVerified: true, ...(bound && { boundByWorker: true, approvedValues: bound.values }), approvedFacts },
  }, { applicationId: item.application_id, candidateId: item.candidate_id });
  if (run.outcome === "route_error") throw new Error("Review checker provider route failed.");
  return { eventType: "agent_review_checked", payload: { outcome: run.outcome,
    checkCount: run.output?.checks.length ?? 0, flaggedCount: run.output?.checks.filter(check => check.status !== "ok").length ?? 0,
    overall: run.output?.overall ?? "unavailable" } };
}

async function boundReviewFacts(requestId: string, applicationId: string, candidateId: string, jobId: string,
  fields: Array<{ label: string }>) {
  // Use the same resolver as preparation so a stale or blocked answer cannot
  // reappear through a different source during Review. Only include fields
  // represented in this snapshot, not the candidate's entire answer bank.
  const snapshot = await getBoundPreparationAnswers(requestId, applicationId, candidateId, jobId, "prepared")
    .catch(error => {
      if (error instanceof BrowserWorkerQueueError && error.status === 409)
        throw new IncompleteHandlerInput("The manual Review evidence is no longer current.");
      throw error;
    });
  const visible = new Set(fields.map(field => reviewLabelKey(field.label)));
  const facts = Object.entries(snapshot.answers).flatMap(([question, value]) => {
    const ref = snapshot.evidence[question];
    if (!ref || ref.sourceRef === "global_application_answer" || !visible.has(reviewLabelKey(question)) ||
        /password|passcode|one.?time code|verification code|secret|credential/i.test(question)) return [];
    return [{ factId: ref.factId, question, value }];
  });
  if (facts.length > 70 || facts.some(f => f.value.length > 1200))
    throw new IncompleteHandlerInput("The manual Review packet exceeds the review limits.");
  return { facts, values: Object.values(snapshot.answers).filter((value): value is string => typeof value === "string") };
}

async function legacyReviewFacts(candidateId: string, jobId: string) {
  const approvedFactRows = await query<{ factId: string; question: string; valueKind: string; value: unknown }>(
    `WITH latest AS (
       SELECT DISTINCT ON (f.id) f.id, f.revision, f.question, f.question_key, f.value_kind, f.disposition,
              f.answer_value, f.review_state, f.expires_at
         FROM candidate_application_facts f
        WHERE f.candidate_id=$1::uuid AND (f.job_id IS NULL OR f.job_id=$2::uuid)
        ORDER BY f.id,f.revision DESC
     )
     SELECT id::text AS "factId",question,value_kind AS "valueKind",answer_value AS value
       FROM latest WHERE review_state='approved' AND disposition='known'
         AND question !~* '(password|passcode|one.?time code|verification code|secret|credential)'
         AND (expires_at IS NULL OR expires_at>now())
       ORDER BY question_key NULLS LAST,id LIMIT 70`, [candidateId, jobId]);
  return approvedFactRows.flatMap(fact => isFactValue(fact.value) && isFactKind(fact.valueKind)
    ? [{ factId: fact.factId, question: fact.question, value: formatApplicationFactValue(fact.value) }] : []);
}

function objectPayload(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringArray(value: unknown, count: number, length: number): string[] {
  return Array.isArray(value) ? value.slice(0, count).filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/[\r\n\t]+/g, " ").trim().slice(0, length)).filter(Boolean) : [];
}

function safeCode(value: unknown): string | null {
  return typeof value === "string" && /^[a-z][a-z0-9_:-]{0,99}$/i.test(value) ? value : null;
}

function safeHost(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 253 || !/^[a-z0-9.-]+$/i.test(value)) return null;
  const host = value.toLowerCase().replace(/\.+$/, "");
  return host && !host.includes("..") ? host : null;
}

function approvedReceiptSenderDomains(portalOrigin: string, companyWebsite: string | null): string[] {
  const domains = new Set<string>();
  const addHost = (value: string | null | undefined) => {
    if (!value) return;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && safeHost(url.hostname)) domains.add(url.hostname.toLowerCase());
    } catch { /* An invalid source is not trusted. */ }
  };
  addHost(portalOrigin);
  addHost(companyWebsite);
  const roots: Array<[RegExp, string[]]> = [
    [/greenhouse\.io$/i, ["greenhouse.io"]], [/lever\.co$/i, ["lever.co"]], [/ashbyhq\.com$/i, ["ashbyhq.com"]],
    [/myworkdayjobs\.com$/i, ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"]],
    [/myworkdaysite\.com$/i, ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"]],
    [/paycomonline\.net$/i, ["paycomonline.net"]], [/paylocity\.com$/i, ["paylocity.com"]],
  ];
  for (const host of [...domains]) for (const [pattern, allowed] of roots) if (pattern.test(host)) for (const domain of allowed) domains.add(domain);
  return [...domains].slice(0, 20);
}

function isFactValue(value: unknown): value is ApplicationFactValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isFactKind(value: string): value is ApplicationFactValueKind {
  return ["text", "boolean", "integer", "decimal", "date", "option"].includes(value);
}

export async function recordHandlerFailure(id: string, attempt: number): Promise<"pending" | "failed"> {
  const retryIndex = Math.max(0, Math.floor(attempt) - 1);
  if (retryIndex >= AI_APPLY_OUTBOX_RETRY_MINUTES.length) {
    await execute(
      `UPDATE ai_apply_outbox
          SET status = 'failed', last_error_code = 'agent_handler_failed',
              locked_until = NULL, updated_at = now()
        WHERE id = $1 AND status = 'running'`,
      [id],
    );
    return "failed";
  }
  const delayMinutes = AI_APPLY_OUTBOX_RETRY_MINUTES[retryIndex];
  await execute(
    `UPDATE ai_apply_outbox
        SET status = 'pending', last_error_code = 'agent_handler_failed',
            next_attempt_at = now() + ($2::text || ' minutes')::interval,
            locked_until = NULL, updated_at = now()
      WHERE id = $1 AND status = 'running'`,
    [id, delayMinutes],
  );
  return "pending";
}

function clampBudget(value: number): number {
  if (!Number.isFinite(value)) return AI_APPLY_DISPATCH_MAX_BATCH;
  return Math.max(0, Math.min(Math.floor(value), AI_APPLY_DISPATCH_MAX_BATCH));
}
