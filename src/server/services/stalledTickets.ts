import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { preparationCheckItems } from "@/lib/preparationExplanation";
import { REVIEW_FALLBACK_REASONS, stalledStopCode, type RecordedStop, type StalledPage, type StalledSummary, type StalledTicket } from "@/lib/stalledTickets";
import { query, queryOne } from "@/server/db/neon";
import { explainPreparation } from "./aiApplyRoutingService";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";

// Read-only. Why each ticket is stopped is answered by explainPreparation, the
// same check behind the ticket's "Why isn't this in AI Apply?" panel. It costs a
// few queries per ticket, so the caller pages through the list in small batches.
export const STALLED_PAGE_SIZE = 20;
const CONCURRENCY = 4;

const READY = `COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
  AND a.applied_at IS NULL AND a.ae_applied_at IS NULL`;

// A missing table or column only removes that piece of the report.
async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    console.error(`[stalled-tickets] read failed (code ${(error as { code?: string } | null)?.code ?? "unknown"})`);
    return null;
  }
}

async function recordedStops(ids: string[]) {
  const [runs, handoffs] = await Promise.all([
    optional(() => query<{ application_id: string; status: string; reason: string | null; never_started: boolean }>(
      `SELECT DISTINCT ON (application_id) application_id, status, result->>'reason' AS reason,
          (status='failed' AND attempt=0 AND COALESCE(result->>'reason','')='worker_pickup_timed_out') AS never_started
         FROM browser_worker_queue_jobs WHERE application_id = ANY($1::uuid[]) AND queue_lane='ai_apply'
        ORDER BY application_id, created_at DESC, id DESC`, [ids])),
    optional(() => query<{ application_id: string; reason: string }>(
      `SELECT application_id, reason FROM browser_worker_queue_handoffs WHERE application_id = ANY($1::uuid[])`, [ids])),
  ]);
  const recorded = new Map<string, RecordedStop>(ids.map(id => [id, {}]));
  for (const run of runs ?? []) {
    Object.assign(recorded.get(run.application_id) ?? {},
      { runStatus: run.status, runReason: run.reason, runNeverStarted: run.never_started });
  }
  for (const handoff of handoffs ?? []) Object.assign(recorded.get(handoff.application_id) ?? {}, { handoffReason: handoff.reason });
  return recorded;
}

type Stop = Pick<StalledTicket, "stop" | "owner" | "alsoFailing" | "host">;

async function explainTicket(id: string, recorded: RecordedStop): Promise<Stop> {
  try {
    const { reason, owner, source, destination, checks } = await explainPreparation(id);
    return {
      stop: stalledStopCode(reason, recorded), owner, host: destination ?? source,
      // "Automation running" is global, so it is shown once for the page instead.
      alsoFailing: preparationCheckItems(checks).filter(([label, ok]) => !ok && label !== "Automation running")
        .map(([label]) => label),
    };
  } catch (error) {
    console.error(`[stalled-tickets] ticket check failed (code ${(error as { code?: string } | null)?.code ?? "unknown"})`);
    return { stop: "check_failed", owner: null, host: null, alsoFailing: [] };
  }
}

export async function listStalledTickets(after: string | null): Promise<StalledPage> {
  const rows = await query<{ id: string; app_number: string | number | null; candidate: string | null;
    title: string | null; company: string | null }>(
    `SELECT a.id, a.app_number, c.name AS candidate, j.title, j.company
       FROM applications a
       LEFT JOIN candidates c ON c.id=a.candidate_id
       LEFT JOIN jobs j ON j.id=a.job_id
      WHERE ${READY} AND ($1::uuid IS NULL OR a.id > $1::uuid)
      ORDER BY a.id LIMIT $2`, [after, STALLED_PAGE_SIZE + 1]);
  const page = rows.slice(0, STALLED_PAGE_SIZE);
  const recorded = page.length ? await recordedStops(page.map(row => row.id)) : new Map<string, RecordedStop>();
  const enabled = isAiApplyQueueEnabled();
  const stops: Stop[] = new Array(page.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, page.length) }, async () => {
    while (next < page.length) {
      const index = next++;
      const id = page[index].id;
      stops[index] = enabled ? await explainTicket(id, recorded.get(id) ?? {})
        : { stop: "ai_apply_off", owner: "Automation manager", host: null, alsoFailing: [] };
    }
  }));
  return {
    tickets: page.map((row, index) => ({
      id: row.id, appNumber: row.app_number === null || row.app_number === undefined ? null : Number(row.app_number),
      candidate: row.candidate, title: row.title, company: row.company, ...stops[index],
    })),
    nextCursor: rows.length > page.length ? page[page.length - 1].id : null,
  };
}

export async function readStalledSummary(): Promise<StalledSummary> {
  await refreshAutomationSnapshot();
  const [paused, ready, review, applied] = await Promise.all([
    isAiApplyPaused(),
    optional(() => queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM applications a WHERE ${READY}`, [])),
    optional(() => queryOne<{ last7: number; last30: number }>(
      `SELECT count(DISTINCT application_id) FILTER (WHERE completed_at > now() - interval '7 days')::int AS last7,
          count(DISTINCT application_id)::int AS last30
         FROM browser_worker_queue_jobs
        WHERE queue_lane='ai_apply' AND completed_at > now() - interval '30 days'
          AND (result->>'reason'='final_review_ready' OR result->>'reason'=ANY($1::text[]))`, [REVIEW_FALLBACK_REASONS])),
    appliedCounts(),
  ]);
  return {
    generatedAt: new Date().toISOString(), aiApplyEnabled: isAiApplyQueueEnabled(), paused,
    readyUnapplied: ready?.n ?? null, review, applied,
  };
}

async function appliedCounts(): Promise<StalledSummary["applied"]> {
  const at = "COALESCE(a.applied_at,a.ae_applied_at)";
  const counts = (where: string) => optional(() => queryOne<{ last7: number; last30: number }>(
    `SELECT count(*) FILTER (WHERE ${at} > now() - interval '7 days')::int AS last7, count(*)::int AS last30
       FROM applications a WHERE ${at} > now() - interval '30 days' AND ${at} <= now() ${where}`, []));
  const [all, ai] = await Promise.all([
    counts(""),
    counts(`AND EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND q.queue_lane='ai_apply')`),
  ]);
  return all && { ...all, aiLast7: ai?.last7 ?? null, aiLast30: ai?.last30 ?? null };
}
