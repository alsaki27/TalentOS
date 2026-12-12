import { query } from "@/server/db/neon";
import type { AutomationActivityEvent } from "@/lib/automationTypes";

export const ACTIVITY_DEFAULT_LIMIT = 100;
export const ACTIVITY_MAX_LIMIT = 200;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export interface ActivityFilters {
  applicationId?: string | null;
  candidateId?: string | null;
  limit?: number;
}

/** Newest first. Payloads are returned as stored; they were redacted when written. */
export async function listAutomationActivity(filters: ActivityFilters = {}): Promise<AutomationActivityEvent[]> {
  const limit = Math.min(Math.max(Math.trunc(filters.limit ?? ACTIVITY_DEFAULT_LIMIT), 1), ACTIVITY_MAX_LIMIT);
  try {
    const rows = await query<{
      id: string; created_at: Date | string; application_id: string; candidate_id: string;
      stage: string; event_type: string; actor_type: string; automation_id: string | null;
      payload: Record<string, unknown> | null;
    }>(
      `SELECT id, created_at, application_id, candidate_id, stage, event_type, actor_type, automation_id, payload
         FROM ai_apply_ticket_events
        WHERE ($1::uuid IS NULL OR application_id = $1::uuid)
          AND ($2::uuid IS NULL OR candidate_id = $2::uuid)
        ORDER BY created_at DESC, id DESC
        LIMIT $3`,
      [filters.applicationId ?? null, filters.candidateId ?? null, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      applicationId: row.application_id,
      candidateId: row.candidate_id,
      stage: row.stage,
      eventType: row.event_type,
      actorType: row.actor_type,
      automationId: row.automation_id ?? null,
      payload: row.payload ?? {},
    }));
  } catch (error) {
    const e = error as { code?: string; message?: string } | null;
    if (e?.code === "42P01" || /relation "[^"]+" does not exist/i.test(e?.message ?? "")) return [];
    throw error;
  }
}
