import { query } from "@/server/db/neon";
import type { AutomationControlKey, AutomationControlState, AutomationPilotCandidate } from "@/lib/automationTypes";

/**
 * Environment is the hard ceiling, the database is the dial. A control is
 * effective only when the environment allows it, its row is enabled and AI
 * Apply is not paused. A missing table means every key is off and nothing is
 * paused; nothing in here throws on read paths.
 */

export class AutomationControlError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) {
    super(message);
    this.name = "AutomationControlError";
  }
}

export const AUTOMATION_CONTROL_KEYS: readonly AutomationControlKey[] = [
  "ai_apply_pause_all", "ai_apply_ticket_events", "ai_apply_agent_dispatcher", "ae_live_handoff",
  "ats_preparation", "account_recovery", "ai_apply_db_pilot_enrollment",
];

interface ControlDefinition {
  label: string;
  description: string;
  envVar: string | null;
  envAllows: () => boolean;
}

const flag = (name: string) => () => process.env[name] === "true";

const DEFINITIONS: Record<AutomationControlKey, ControlDefinition> = {
  ai_apply_pause_all: {
    label: "Pause all AI Apply automation",
    description: "Stops new AI Apply claims by workers, outbox dispatch, new account recovery and new routing of AI Apply tickets. Work already in flight finishes or parks.",
    envVar: null,
    envAllows: () => true,
  },
  ai_apply_ticket_events: {
    label: "Ticket timeline events",
    description: "Records the AI Apply ticket timeline that the agents and the activity feed read.",
    envVar: "AI_APPLY_TICKET_EVENTS_ENABLED",
    envAllows: flag("AI_APPLY_TICKET_EVENTS_ENABLED"),
  },
  ai_apply_agent_dispatcher: {
    label: "AI agent dispatcher",
    description: "Runs the scheduled AI Apply outbox dispatcher that drives the AI agents.",
    envVar: "AI_APPLY_AGENTS_ENABLED",
    envAllows: flag("AI_APPLY_AGENTS_ENABLED"),
  },
  ae_live_handoff: {
    label: "AE live browser help",
    description: "Lets lab PCs hand a live browser to an application engineer when a form needs a human.",
    envVar: "AE_LIVE_HANDOFF_ENABLED",
    envAllows: flag("AE_LIVE_HANDOFF_ENABLED"),
  },
  ats_preparation: {
    label: "ATS form preparation",
    description: "Lets lab PCs prepare (never submit) forms on the approved ATS portals.",
    envVar: "AI_APPLY_ATS_PREPARATION_ENABLED",
    envAllows: flag("AI_APPLY_ATS_PREPARATION_ENABLED"),
  },
  account_recovery: {
    label: "Password reset and email verification bot",
    description: "Lets the recovery broker run password resets and email verification for employer portal accounts.",
    envVar: "ACCOUNT_RECOVERY_ENABLED",
    envAllows: flag("ACCOUNT_RECOVERY_ENABLED"),
  },
  ai_apply_db_pilot_enrollment: {
    label: "Pilot candidates managed in TalentOS",
    description: "Adds the candidates listed in TalentOS to the AI Apply pilot, on top of the pilot configured in the environment.",
    envVar: "AI_APPLY_ROLLOUT=pilot and AI_APPLY_PILOT_SOURCE=database",
    envAllows: () => process.env.AI_APPLY_ROLLOUT === "pilot" && process.env.AI_APPLY_PILOT_SOURCE === "database",
  },
};

interface Row { enabled: boolean; reason: string | null; updatedBy: string | null; updatedAt: string | null }
interface Snapshot {
  cacheKey: string;
  at: number;
  rows: Map<AutomationControlKey, Row>;
  pilotTable: boolean;
  pilotIds: string[];
}

const CACHE_TTL_MS = 30_000;
let snapshot: Snapshot | null = null;
let refreshId = 0;
let publishedRefreshId = 0;
let lastWarmup: Pick<Snapshot, "cacheKey" | "at"> | null = null;

const currentCacheKey = () => process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL ?? "default";
const isKey = (value: unknown): value is AutomationControlKey =>
  typeof value === "string" && (AUTOMATION_CONTROL_KEYS as readonly string[]).includes(value);

export function clearAutomationControlCache(): void {
  snapshot = null;
  lastWarmup = null;
  publishedRefreshId = ++refreshId;
}

async function loadSnapshot(cacheKey: string): Promise<Snapshot> {
  const next: Snapshot = { cacheKey, at: Date.now(), rows: new Map(), pilotTable: false, pilotIds: [] };
  try {
    const tables = await query<{ controls: string | null; pilots: string | null }>(
      `SELECT to_regclass('automation_controls')::text AS controls, to_regclass('ai_apply_pilot_candidates')::text AS pilots`);
    const meta = Array.isArray(tables) ? tables[0] : undefined;
    if (!meta?.controls) return next;
    const rows = await query<{ key: string; enabled: boolean; reason: string | null; updated_by: string | null; updated_at: Date | string | null }>(
      `SELECT key, enabled, reason, updated_by::text AS updated_by, updated_at FROM automation_controls`);
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!isKey(row?.key)) continue;
      next.rows.set(row.key, {
        enabled: row.enabled === true,
        reason: row.reason ?? null,
        updatedBy: row.updated_by ?? null,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      });
    }
    next.pilotTable = Boolean(meta.pilots);
    // Only pay for the pilot list when the environment could use it.
    if (next.pilotTable && DEFINITIONS.ai_apply_db_pilot_enrollment.envAllows() &&
        next.rows.get("ai_apply_db_pilot_enrollment")?.enabled) {
      const ids = await query<{ candidate_id: string }>(
        `SELECT candidate_id::text AS candidate_id FROM ai_apply_pilot_candidates WHERE active`);
      next.pilotIds = (Array.isArray(ids) ? ids : []).map(row => String(row.candidate_id).toLowerCase());
    }
  } catch {
    next.rows = new Map();
    next.pilotTable = false;
    next.pilotIds = [];
  }
  return next;
}

/** Load (or reuse for 30 seconds) the control snapshot. Never throws. */
export async function refreshAutomationSnapshot(force = false): Promise<void> {
  await getSnapshot(force);
}

async function getSnapshot(force = false): Promise<Snapshot> {
  const key = currentCacheKey();
  if (!force && snapshot && snapshot.cacheKey === key && Date.now() - snapshot.at < CACHE_TTL_MS) return snapshot;
  // A Worker request can end while its database I/O is pending. Other
  // requests may reuse the completed value, but must be able to read on
  // their own connection if the request that started a refresh is gone.
  const id = ++refreshId;
  const loaded = await loadSnapshot(key);
  if (id > publishedRefreshId) {
    snapshot = loaded;
    publishedRefreshId = id;
  }
  return loaded;
}

function computeState(controlKey: AutomationControlKey, snap: Snapshot): AutomationControlState {
  const def = DEFINITIONS[controlKey];
  const row = snap.rows.get(controlKey);
  const dbEnabled = row?.enabled === true;
  const envAllows = def.envAllows();
  const paused = snap.rows.get("ai_apply_pause_all")?.enabled === true;
  const effective = controlKey === "ai_apply_pause_all" ? dbEnabled : envAllows && dbEnabled && !paused;
  return {
    key: controlKey, label: def.label, description: def.description, envVar: def.envVar,
    envAllows, dbEnabled, effective,
    updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? null, reason: row?.reason ?? null,
  };
}

export async function listAutomationControlStates(): Promise<AutomationControlState[]> {
  const snap = await getSnapshot();
  return AUTOMATION_CONTROL_KEYS.map(key => computeState(key, snap));
}

export async function isAutomationEffective(key: AutomationControlKey): Promise<boolean> {
  return computeState(key, await getSnapshot()).effective;
}

/** Environment ceiling and database row, without the pause. For in-flight work that may finish while paused. */
export async function isAutomationEnabledIgnoringPause(key: AutomationControlKey): Promise<boolean> {
  const state = computeState(key, await getSnapshot());
  return state.envAllows && state.dbEnabled;
}

export async function isAiApplyPaused(): Promise<boolean> {
  return computeState("ai_apply_pause_all", await getSnapshot()).dbEnabled;
}

/**
 * Synchronous reads for call sites that build SQL synchronously. They use the
 * last loaded snapshot and kick off a background refresh when it is stale.
 * Before the first load everything reads as off, which is today's behaviour.
 */
function peekSnapshot(): Snapshot | null {
  const key = currentCacheKey();
  const now = Date.now();
  if ((!snapshot || snapshot.cacheKey !== key || now - snapshot.at >= CACHE_TTL_MS) &&
      (!lastWarmup || lastWarmup.cacheKey !== key || now - lastWarmup.at >= CACHE_TTL_MS)) {
    // A best-effort warmup for synchronous callers only. Even if the Worker
    // cancels it, an explicit refresh will start its own read.
    lastWarmup = { cacheKey: key, at: now };
    void getSnapshot().catch(() => undefined);
  }
  return snapshot && snapshot.cacheKey === key ? snapshot : null;
}

export function isAutomationEffectiveCached(key: AutomationControlKey): boolean {
  const snap = peekSnapshot();
  return snap ? computeState(key, snap).effective : false;
}

/** Active DB pilot candidate ids, only when ai_apply_db_pilot_enrollment is effective. */
export function dbPilotCandidateIdsCached(): string[] | null {
  const snap = peekSnapshot();
  if (!snap || !snap.pilotTable || !computeState("ai_apply_db_pilot_enrollment", snap).effective) return null;
  return snap.pilotIds;
}

/** New-work scope stays pause-gated. Only existing leased results may ignore pause, never the ceiling or DB dial. */
export function dbPilotEnrollmentActiveCached(ignorePause = false): boolean {
  const snap = peekSnapshot();
  if (!snap || !snap.pilotTable) return false;
  const state = computeState("ai_apply_db_pilot_enrollment", snap);
  return ignorePause ? state.envAllows && state.dbEnabled : state.effective;
}

export async function setAutomationControl(
  key: AutomationControlKey, enabled: boolean, reason: string, actor: string | null,
): Promise<AutomationControlState> {
  if (!isKey(key)) throw new AutomationControlError("unknown_control", 400, "Unknown automation control.");
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 3 || trimmed.length > 300) {
    throw new AutomationControlError("invalid_reason", 400, "Reason must be 3 to 300 characters.");
  }
  const def = DEFINITIONS[key];
  if (enabled && !def.envAllows()) {
    throw new AutomationControlError("env_ceiling_off", 409,
      `Cannot turn this on: ${def.envVar ?? "the environment ceiling"} is not enabled in the environment.`);
  }
  let updated: unknown[];
  try {
    updated = await query(
      `INSERT INTO automation_controls (key, enabled, reason, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (key) DO UPDATE SET enabled=EXCLUDED.enabled, reason=EXCLUDED.reason,
         updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING key`, [key, enabled, trimmed, actor]);
  } catch {
    clearAutomationControlCache();
    throw new AutomationControlError("not_installed", 503, "Automation controls are not installed (migration 182).");
  }
  void updated;
  clearAutomationControlCache();
  const snap = await getSnapshot(true);
  return computeState(key, snap);
}

export async function listPilotCandidates(): Promise<AutomationPilotCandidate[] | null> {
  try {
    const exists = await query<{ t: string | null }>(`SELECT to_regclass('ai_apply_pilot_candidates')::text AS t`);
    if (!exists?.[0]?.t) return null;
    const rows = await query<{ candidate_id: string; name: string | null; active: boolean; added_at: Date | string; note: string | null }>(
      `SELECT p.candidate_id::text AS candidate_id, c.name, p.active, p.added_at, p.note
         FROM ai_apply_pilot_candidates p LEFT JOIN candidates c ON c.id = p.candidate_id
        ORDER BY p.added_at DESC LIMIT 500`);
    return rows.map(row => ({
      candidateId: row.candidate_id, name: row.name ?? null, active: row.active === true,
      addedAt: new Date(row.added_at).toISOString(), note: row.note ?? null,
    }));
  } catch {
    return null;
  }
}

export async function addPilotCandidate(candidateId: string, note: string | null, actor: string | null): Promise<AutomationPilotCandidate> {
  try {
    const rows = await query<{ candidate_id: string; name: string | null; active: boolean; added_at: Date | string; note: string | null }>(
      `WITH ins AS (
         INSERT INTO ai_apply_pilot_candidates (candidate_id, active, note, added_by, added_at)
         SELECT c.id, true, $2, $3, now() FROM candidates c WHERE c.id = $1::uuid
         ON CONFLICT (candidate_id) DO UPDATE SET active=true, note=EXCLUDED.note, added_by=EXCLUDED.added_by, added_at=now()
         RETURNING candidate_id, active, added_at, note)
       SELECT ins.candidate_id::text AS candidate_id, c.name, ins.active, ins.added_at, ins.note
         FROM ins JOIN candidates c ON c.id = ins.candidate_id`, [candidateId, note, actor]);
    const row = rows[0];
    if (!row) throw new AutomationControlError("candidate_not_found", 404, "Candidate not found.");
    clearAutomationControlCache();
    return { candidateId: row.candidate_id, name: row.name ?? null, active: row.active === true,
      addedAt: new Date(row.added_at).toISOString(), note: row.note ?? null };
  } catch (error) {
    if (error instanceof AutomationControlError) throw error;
    throw new AutomationControlError("not_installed", 503, "Pilot candidates are not installed (migration 182).");
  }
}

export async function removePilotCandidate(candidateId: string): Promise<boolean> {
  try {
    const rows = await query(`DELETE FROM ai_apply_pilot_candidates WHERE candidate_id = $1::uuid RETURNING candidate_id`, [candidateId]);
    clearAutomationControlCache();
    return rows.length > 0;
  } catch {
    throw new AutomationControlError("not_installed", 503, "Pilot candidates are not installed (migration 182).");
  }
}
