// Shared contract for the Automation Control Center (/automation).
// Server routes return these shapes; the page renders them. Every section of
// the overview may be null when its tables are not installed yet; the table
// names are then listed in `missing` so the page can say so plainly.

export type AutomationControlKey =
  | "ai_apply_pause_all"
  | "ai_apply_ticket_events"
  | "ai_apply_agent_dispatcher"
  | "ae_live_handoff"
  | "ats_preparation"
  | "account_recovery"
  | "ai_apply_db_pilot_enrollment";

export interface AutomationControlState {
  key: AutomationControlKey;
  label: string;
  description: string;
  /** Environment variable that must also allow the automation; null when none applies. */
  envVar: string | null;
  envAllows: boolean;
  dbEnabled: boolean;
  /** envAllows && dbEnabled && not paused (pause applies to every key except the pause itself). */
  effective: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  reason: string | null;
}

export interface AutomationQueueCounts {
  queued: number; leased: number; parked: number; prepared: number;
  needs_human: number; failed: number; submission_unknown: number;
}

export interface AutomationWorkerState {
  id: string; label: string; lastSeenAt: string | null; online: boolean;
  advertisedCandidates: number; currentApplicationId: string | null;
}

export interface AutomationAgentState {
  automationId: string; label: string; mode: "off" | "shadow" | "suggest" | "auto" | null;
  maxCallsPerHour: number | null; runs24h: number; ok24h: number; errors24h: number;
  suggestionsPending: number;
}

export interface AutomationOverview {
  preparation?: {
    publicHttps?: boolean;
    sites: { host: string; portal: string }[];
    serverEnabled: boolean;
    rounds: number;
    minutes: number;
  };
  generatedAt: string;
  paused: boolean;
  controls: AutomationControlState[];
  queue: AutomationQueueCounts | null;
  handoffs: { open: number; parked: number; oldestParkedMinutes: number | null } | null;
  workers: AutomationWorkerState[] | null;
  agents: AutomationAgentState[] | null;
  outbox: { pending: number; running: number; failed: number; oldestPendingMinutes: number | null } | null;
  recovery: { active: number; failed24h: number; completed24h: number } | null;
  answersNeeded: number | null;
  reviewReady: number | null;
  cost24hUsd: number | null;
  missing: string[];
}

export interface AutomationActivityEvent {
  id: string; createdAt: string; applicationId: string; candidateId: string;
  stage: string; eventType: string; actorType: string; automationId: string | null;
  payload: Record<string, unknown>;
}

export interface AutomationPilotCandidate {
  candidateId: string; name: string | null; active: boolean; addedAt: string; note: string | null;
}
