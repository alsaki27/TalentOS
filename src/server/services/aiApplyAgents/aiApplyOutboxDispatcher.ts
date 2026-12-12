import { execute, query, sql } from "@/server/db/neon";
import { runAnswerMatcher } from "@/lib/ai/ai-apply-agents/answerMatcher";
import type { AnswerMatcherInput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { formatApplicationFactValue, normalizeApplicationQuestion, type ApplicationFactValue, type ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import { runAiApplyPostingScreener } from "./postingScreenerService";
import { runAnswerDrafterAgent } from "@/lib/ai/ai-apply-agents/answerDrafter";
import type { PostingScreenFactKind } from "@/lib/ai/ai-apply-agents/postingScreener";
import { runAiApplyBlockerTriage } from "./blockerTriageService";
import { buildTicketContext, getWorkerResultQuestions } from "./ticketContext";
import { emitTicketEvent } from "./ticketEvents";
import { isAiApplyAgentId, type AiApplyAgentId } from "./aiApplyAgentSettings";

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
  ai_apply_answer_matcher: handleAnswerMatcherWorkerResult,
  ai_apply_blocker_triage: handleBlockerTriageWorkerResult,
  ai_apply_answer_drafter: handleAnswerDrafterWorkerResult,
};

/**
 * Claims and processes a bounded batch. Every model call is awaited by the cron
 * request; there is no waitUntil/fire-and-forget work to be cut off by Workers.
 */
export async function dispatchAiApplyOutbox(options: {
  handlers?: Partial<Record<AiApplyAgentId, AiApplyOutboxHandler>>;
  budget?: number;
} = {}): Promise<AiApplyOutboxDispatchResult> {
  const budget = clampBudget(options.budget ?? AI_APPLY_DISPATCH_BUDGET_PER_MINUTE);
  const result: AiApplyOutboxDispatchResult = { claimed: 0, done: 0, skipped: 0, retried: 0, failed: 0 };
  await recoverExpiredClaims();
  await skipDisabledOutboxRows();
  await skipHourlyCappedOutboxRows();
  const items = await claimDueRows(budget);
  result.claimed = items.length;
  const handlers = options.handlers ?? AI_APPLY_OUTBOX_HANDLERS;

  await Promise.all(items.map(async (item) => {
    if (!isAiApplyAgentId(item.automation_id)) {
      await finishOutbox(item.id, "skipped", "unsupported_agent");
      result.skipped++;
      return;
    }
    const handler = handlers[item.automation_id];
    const expectedEvent = item.automation_id === "ai_apply_posting_screener" ? "ticket_routed" : "worker_result_stored";
    if (!handler || item.event_type !== expectedEvent) {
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
      const state = await recordHandlerFailure(item.id, item.attempts);
      if (state === "failed") result.failed++;
      else result.retried++;
    }
  }));
  return result;
}

/** Atomic claim: one global advisory lock serializes minute-budget checks and claims. */
export async function claimDueRows(budget: number): Promise<AiApplyOutboxItem[]> {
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
              row_number() OVER (PARTITION BY o.automation_id ORDER BY o.created_at, o.id) AS agent_rank
         FROM ai_apply_outbox o
         JOIN ai_apply_ticket_events e ON e.id = o.event_id
         JOIN ai_apply_agent_settings s ON s.automation_id = o.automation_id
         LEFT JOIN running_by_agent r ON r.automation_id = o.automation_id
         LEFT JOIN runs_by_agent h ON h.automation_id = o.automation_id
         CROSS JOIN dispatch_lock l
         CROSS JOIN current_minute m
        WHERE l.acquired = true
          AND s.mode <> 'off'
          AND o.status = 'pending'
          AND o.next_attempt_at <= now()
     ), eligible AS MATERIALIZED (
       SELECT o.id
         FROM ranked r
         JOIN ai_apply_outbox o ON o.id = r.id
        WHERE r.agent_rank <= LEAST($2 - r.running_count, r.max_calls_per_hour - r.hourly_count)
     ), globally_ranked AS MATERIALIZED (
       SELECT o.id,
              row_number() OVER (ORDER BY o.created_at, o.id) AS dispatch_rank
         FROM eligible e
         JOIN ai_apply_outbox o ON o.id = e.id
     ), due AS MATERIALIZED (
       SELECT o.id
         FROM globally_ranked g
         JOIN ai_apply_outbox o ON o.id = g.id
         CROSS JOIN current_minute m
        WHERE g.dispatch_rank <= GREATEST(0, LEAST($1, $3 - m.claimed))
        ORDER BY o.created_at, o.id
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
    [budget, AI_APPLY_AGENT_MAX_CONCURRENCY, AI_APPLY_DISPATCH_BUDGET_PER_MINUTE, AI_APPLY_OUTBOX_LEASE_SECONDS],
  );
}

async function skipDisabledOutboxRows(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox o
        SET status = 'skipped', last_error_code = 'agent_mode_off',
            locked_until = NULL, updated_at = now()
      WHERE o.status = 'pending' AND o.next_attempt_at <= now()
        AND NOT EXISTS (SELECT 1 FROM ai_apply_agent_settings s
                         WHERE s.automation_id = o.automation_id AND s.mode <> 'off')`,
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
      WHERE status = 'running' AND locked_until <= now()`,
    [AI_APPLY_OUTBOX_RETRY_MINUTES.length + 1, AI_APPLY_OUTBOX_RETRY_MINUTES.length],
  );
}

async function skipHourlyCappedOutboxRows(): Promise<void> {
  await execute(
    `UPDATE ai_apply_outbox o
        SET status = 'skipped', last_error_code = 'agent_hourly_cap',
            locked_until = NULL, updated_at = now()
      FROM ai_apply_agent_settings setting
      WHERE setting.automation_id = o.automation_id
        AND o.status = 'pending' AND o.next_attempt_at <= now()
        AND (SELECT count(*) FROM ai_apply_agent_runs r
              WHERE r.automation_id = o.automation_id
                AND r.created_at >= now() - interval '1 hour') >= setting.max_calls_per_hour`,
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
    const kind: PostingScreenFactKind | null = /sponsor|visa/.test(question) ? "sponsorship" : /work authorization|authorized to work/.test(question) ? "work_authorization" :
      /location|commute/.test(question) ? "location" : /relocat/.test(question) ? "relocation" : /clearance/.test(question) ? "clearance" : null;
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

async function handleAnswerMatcherWorkerResult(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const questions = await getWorkerResultQuestions({
    requestId: item.request_id,
    applicationId: item.application_id,
    candidateId: item.candidate_id,
  });
  if (!questions.length) throw new IncompleteHandlerInput("No reported questions on worker result event.");
  const context = await buildTicketContext(item.application_id, ["candidateFacts", "globalAnswers"]);
  if (context.candidateId !== item.candidate_id) throw new IncompleteHandlerInput("Event candidate does not match application.");
  const input: AnswerMatcherInput = {
    questions: questions.map((question) => ({ question })),
    facts: (context.candidateFacts ?? []).flatMap((fact) =>
      isFactValue(fact.value) && isFactKind(fact.valueKind)
        ? [{ id: fact.id, question: fact.question, revision: fact.revision, valueKind: fact.valueKind, value: fact.value }]
        : []),
    globalAnswers: (context.globalAnswers ?? []).flatMap((answer) =>
      isFactValue(answer.value) && isFactKind(answer.valueKind)
        ? [{ id: answer.id, question: answer.question, revision: answer.revision, valueKind: answer.valueKind }]
        : []),
  };
  const run = await runAnswerMatcher(input, { applicationId: item.application_id, candidateId: item.candidate_id });
  if (run.outcome === "route_error") throw new Error("Answer matcher provider route failed.");
  return { eventType: "agent_answer_matcher_completed", payload: {
    outcome: run.outcome,
    matchedCount: run.output?.matches.filter((match) => match.sameMeaning).length ?? 0,
    questionCount: questions.length,
    confidence: run.output?.matches.length ? Math.min(...run.output.matches.map((match) => match.confidence)) : 0,
  } };
}

async function handleAnswerDrafterWorkerResult(item: AiApplyOutboxItem): Promise<AiApplyOutboxCompletion> {
  const payload = objectPayload(item.payload);
  if (payload.resultStatus !== "needs_human" || !["missing_required_answers", "missing_verified_contact"].includes(String(payload.reasonCode))) {
    throw new IncompleteHandlerInput("Worker result is not a missing-answer request.");
  }
  // Question labels intentionally stay out of the redacted timeline payload.
  // Fetch them from the immutable worker result using the event-bound identity.
  const questions = await getWorkerResultQuestions({
    requestId: item.request_id,
    applicationId: item.application_id,
    candidateId: item.candidate_id,
  });
  if (!questions.length) throw new IncompleteHandlerInput("No reported questions on worker result event.");
  const context = await buildTicketContext(item.application_id, ["candidateFacts"]);
  if (context.candidateId !== item.candidate_id) throw new IncompleteHandlerInput("Event candidate does not match application.");
  const facts = (context.candidateFacts ?? []).flatMap((fact) => isFactValue(fact.value)
    ? [{ id: fact.id, question: fact.question, normalized: normalizeApplicationQuestion(fact.question), value: formatApplicationFactValue(fact.value) }]
    : []);
  const unmatched = questions.filter((question) => {
    const normalized = normalizeApplicationQuestion(question);
    return normalized && !facts.some((fact) => fact.normalized === normalized);
  }).slice(0, 3);
  if (!unmatched.length) throw new IncompleteHandlerInput("All reported questions already have exact approved facts.");
  let drafts = 0;
  for (const question of unmatched) {
    const run = await runAnswerDrafterAgent({
      question, options: [], resumeSummary: "",
      approvedFacts: facts.map(({ id, question: factQuestion, value }) => ({ id, question: factQuestion, value })),
      submissionHistory: [],
    }, { candidateId: item.candidate_id, applicationId: item.application_id });
    if (run.outcome === "route_error") throw new Error("Answer drafter provider route failed.");
    if (run.outcome === "ok") drafts++;
  }
  return { eventType: "agent_answer_drafted", payload: { outcome: drafts ? "suggested" : "no_draft", draftCount: drafts } };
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
