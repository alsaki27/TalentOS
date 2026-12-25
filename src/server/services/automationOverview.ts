import { query } from "@/server/db/neon";
import { registeredPreparationSites } from "./browserWorkerEmployerPolicy";
import { answerChecksEnabled, checkingAnswersSql } from "./aiApplyAgents/answerHandoff";
import type {
  AutomationAgentState,
  AutomationControlState,
  AutomationOverview,
  AutomationQueueCounts,
  AutomationWorkerState,
} from "@/lib/automationTypes";

// Every section is read independently so one missing table (or one bad query)
// never takes the whole overview down. Nothing selected here is a secret, an
// email address, a link or a message body.

export interface AutomationOverviewDeps {
  controls: () => Promise<AutomationControlState[]>;
  paused: () => Promise<boolean>;
}

const WORKER_ONLINE_WINDOW = "2 minutes";

interface PgLikeError { code?: string; message?: string }

function relationFromError(error: unknown): string | null {
  const e = (error ?? {}) as PgLikeError;
  const match = /relation "([^"]+)" does not exist/i.exec(e.message ?? "");
  if (match) return match[1].split(".").pop() ?? match[1];
  return e.code === "42P01" ? "" : null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function minutes(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

async function section<T>(name: string, primaryTable: string, missing: Set<string>, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    const relation = relationFromError(error);
    if (relation !== null) {
      missing.add(relation || primaryTable);
    } else {
      const code = (error as PgLikeError | null)?.code ?? "unknown";
      console.error(`[automation-overview] section ${name} failed (code ${code})`);
    }
    return null;
  }
}

async function queueCounts(): Promise<AutomationQueueCounts> {
  // Open states are shown as they are now; finished states cover the last 24 hours.
  const rows = await query<{ status: string; count: string }>(
    `SELECT status, count(*)::text AS count
       FROM browser_worker_queue_jobs
      WHERE queue_lane = 'ai_apply'
        AND (status IN ('queued','leased','parked','submission_unknown')
             OR COALESCE(completed_at, created_at) >= now() - interval '24 hours')
      GROUP BY status`,
  );
  const counts: AutomationQueueCounts = {
    queued: 0, leased: 0, parked: 0, prepared: 0, needs_human: 0, failed: 0, submission_unknown: 0,
  };
  for (const row of rows) {
    if (row.status in counts) counts[row.status as keyof AutomationQueueCounts] = num(row.count);
  }
  return counts;
}

async function handoffCounts() {
  const rows = await query<{ open: string; parked: string; oldest_parked_minutes: string | null }>(
    `SELECT count(*) FILTER (WHERE status IN ('queued','claimed','focus_requested','focused','resume_requested')
                              AND deadline_at > now())::text AS open,
            count(*) FILTER (WHERE status = 'parked')::text AS parked,
            floor(extract(epoch FROM (now() - min(created_at) FILTER (WHERE status = 'parked'))) / 60)::text
              AS oldest_parked_minutes
       FROM browser_handoff_tickets`,
  );
  const row = rows[0];
  return {
    open: num(row?.open),
    parked: num(row?.parked),
    oldestParkedMinutes: minutes(row?.oldest_parked_minutes),
  };
}

async function workerStates(): Promise<AutomationWorkerState[]> {
  const rows = await query<{
    id: string; label: string; last_seen_at: Date | string | null; online: boolean;
    advertised: number | string | null; current_application_id: string | null;
  }>(
    `SELECT w.id, w.label, w.last_seen_at,
            COALESCE(w.last_seen_at > now() - interval '${WORKER_ONLINE_WINDOW}', false) AS online,
            COALESCE(cardinality(w.advertised_candidate_ids), 0) AS advertised,
            (SELECT q.application_id FROM browser_worker_queue_jobs q
              WHERE q.worker_id = w.id AND q.status = 'leased'
              ORDER BY q.created_at DESC LIMIT 1) AS current_application_id
       FROM browser_worker_queue_workers w
      WHERE w.revoked_at IS NULL
      ORDER BY w.last_seen_at DESC NULLS LAST, w.label, w.id
      LIMIT 200`,
  );
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    online: row.online === true,
    advertisedCandidates: num(row.advertised),
    currentApplicationId: row.current_application_id ?? null,
  }));
}

async function agentStates(): Promise<AutomationAgentState[]> {
  // Freefall's stop records are plain logs, not agent runs.
  const rows = await query<{
    automation_id: string; label: string; mode: AutomationAgentState["mode"];
    max_calls_per_hour: number | string | null; runs24h: string; ok24h: string; errors24h: string; pending: string;
  }>(
    `SELECT a.id AS automation_id, a.label, s.mode, s.max_calls_per_hour,
            (SELECT count(*) FROM ai_apply_agent_runs r
              WHERE r.automation_id = a.id AND r.prompt_version <> 'freefall-observe-v1' AND r.created_at >= now() - interval '24 hours')::text AS runs24h,
            (SELECT count(*) FROM ai_apply_agent_runs r
              WHERE r.automation_id = a.id AND r.prompt_version <> 'freefall-observe-v1' AND r.created_at >= now() - interval '24 hours'
                AND r.outcome = 'ok')::text AS ok24h,
            (SELECT count(*) FROM ai_apply_agent_runs r
              WHERE r.automation_id = a.id AND r.prompt_version <> 'freefall-observe-v1' AND r.created_at >= now() - interval '24 hours'
                AND r.outcome IN ('parse_error','guard_rejected','route_error'))::text AS errors24h,
            (SELECT count(*) FROM ai_apply_agent_suggestions g
              WHERE g.automation_id = a.id AND g.status = 'proposed')::text AS pending
       FROM ai_automations a
       LEFT JOIN ai_apply_agent_settings s ON s.automation_id = a.id
      WHERE a.group_label = 'AI Apply Agents'
      ORDER BY a.label, a.id`,
  );
  return rows.map((row) => ({
    automationId: row.automation_id,
    label: row.label,
    mode: row.mode ?? null,
    maxCallsPerHour: row.max_calls_per_hour === null || row.max_calls_per_hour === undefined ? null : num(row.max_calls_per_hour),
    runs24h: num(row.runs24h),
    ok24h: num(row.ok24h),
    errors24h: num(row.errors24h),
    suggestionsPending: num(row.pending),
  }));
}

async function outboxHealth() {
  const rows = await query<{ pending: string; running: string; failed: string; oldest_pending_minutes: string | null }>(
    `SELECT count(*) FILTER (WHERE status = 'pending')::text AS pending,
            count(*) FILTER (WHERE status = 'running')::text AS running,
            count(*) FILTER (WHERE status = 'failed')::text AS failed,
            floor(extract(epoch FROM (now() - min(created_at) FILTER (WHERE status = 'pending'))) / 60)::text
              AS oldest_pending_minutes
       FROM ai_apply_outbox`,
  );
  const row = rows[0];
  return {
    pending: num(row?.pending),
    running: num(row?.running),
    failed: num(row?.failed),
    oldestPendingMinutes: minutes(row?.oldest_pending_minutes),
  };
}

async function recoveryCounts() {
  const rows = await query<{ active: string; failed24h: string; completed24h: string }>(
    `SELECT count(*) FILTER (WHERE state IN ('requested','email_matched','secret_ready','secret_consumed'))::text AS active,
            count(*) FILTER (WHERE state = 'failed' AND updated_at >= now() - interval '24 hours')::text AS failed24h,
            count(*) FILTER (WHERE state = 'completed'
                              AND COALESCE(completed_at, updated_at) >= now() - interval '24 hours')::text AS completed24h
       FROM employer_account_recovery_requests`,
  );
  const row = rows[0];
  return { active: num(row?.active), failed24h: num(row?.failed24h), completed24h: num(row?.completed24h) };
}

// Same conditions as the answer tickets in browserHandoffService.listAeAssist,
// without the per-viewer assignment filter or the question lookup.
async function answersNeededCount(): Promise<number> {
  const rows = await query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
       JOIN LATERAL (
         SELECT * FROM browser_worker_queue_jobs
          WHERE application_id = a.id
          ORDER BY created_at DESC, id DESC LIMIT 1
       ) q ON true
      WHERE COALESCE(a.application_stage, a.ae_stage) = 'ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND j.is_active
        AND q.queue_lane = 'ai_apply' AND q.status = 'needs_human'
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
        ${await answerChecksEnabled() ? `AND NOT (${checkingAnswersSql("q")})` : ""}
        AND CASE WHEN jsonb_typeof(q.result->'missingQuestions') = 'array'
                 THEN jsonb_array_length(q.result->'missingQuestions') > 0 ELSE false END
        AND q.candidate_id = a.candidate_id AND q.job_id = a.job_id`,
  );
  return num(rows[0]?.count);
}

// Same conditions as the review tickets in listAeAssist, without the assignment filter.
async function reviewReadyCount(): Promise<number> {
  const rows = await query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
      WHERE COALESCE(a.application_stage, a.ae_stage) IN ('ready_for_review','ready_for_application')
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL`,
  );
  return num(rows[0]?.count);
}

async function cost24h(): Promise<number> {
  const rows = await query<{ cost: string | null }>(
    `SELECT COALESCE(sum(e.estimated_cost_usd), 0)::text AS cost
       FROM ai_usage_events e JOIN ai_automations a ON a.id = e.automation_id
      WHERE a.group_label = 'AI Apply Agents' AND e.created_at >= now() - interval '24 hours'`,
  );
  return num(rows[0]?.cost);
}

export async function buildAutomationOverview(deps: AutomationOverviewDeps): Promise<AutomationOverview> {
  const missing = new Set<string>();
  const [controls, paused, queue, handoffs, workers, agents, outbox, recovery, answersNeeded, reviewReady, cost] =
    await Promise.all([
      deps.controls().catch(() => {
        console.error("[automation-overview] section controls failed");
        return [] as AutomationControlState[];
      }),
      deps.paused().catch(() => {
        console.error("[automation-overview] section paused failed");
        return false;
      }),
      section("queue", "browser_worker_queue_jobs", missing, queueCounts),
      section("handoffs", "browser_handoff_tickets", missing, handoffCounts),
      section("workers", "browser_worker_queue_workers", missing, workerStates),
      section("agents", "ai_apply_agent_settings", missing, agentStates),
      section("outbox", "ai_apply_outbox", missing, outboxHealth),
      section("recovery", "employer_account_recovery_requests", missing, recoveryCounts),
      section("answersNeeded", "browser_worker_queue_jobs", missing, answersNeededCount),
      section("reviewReady", "applications", missing, reviewReadyCount),
      section("cost24hUsd", "ai_usage_events", missing, cost24h),
    ]);
  return {
    generatedAt: new Date().toISOString(),
    preparation: {
      publicHttps: process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION==="true" && registeredPreparationSites().length>0,
      sites: registeredPreparationSites().map(site => ({host:new URL(site.origin).hostname, portal:site.portal})),
      serverEnabled: !paused && controls.some(c=>c.key==="ats_preparation" && c.effective) &&
        process.env.BROWSER_WORKER_QUEUE_ENABLED==="true" && process.env.AI_APPLY_QUEUE_ENABLED==="true" &&
        process.env.AI_APPLY_AGENTS_ENABLED==="true" && process.env.TALENTOS_FORM_NAVIGATOR_ENABLED==="true",
      rounds: /^[1-3]$/.test(process.env.TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS ?? "") ? Number(process.env.TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS) : 0,
      minutes: /^[1-5]$/.test(process.env.TALENTOS_FORM_NAVIGATOR_MAX_MINUTES ?? "") ? Number(process.env.TALENTOS_FORM_NAVIGATOR_MAX_MINUTES) : 0,
    },
    paused,
    controls,
    queue,
    handoffs,
    workers,
    agents,
    outbox,
    recovery,
    answersNeeded,
    reviewReady,
    cost24hUsd: cost,
    missing: [...missing].sort(),
  };
}
