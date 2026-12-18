// Contract for the read-only ticket journey (/automation/tickets/[applicationId]).
// Every entry is already redacted: no answers, values, emails, passwords or links.

export type JourneyDetailValue = string | number | boolean | null;

export interface JourneyEntry {
  /** ISO timestamp. */
  at: string;
  /** Table or feature the entry came from, e.g. "stage_history", "worker_queue". */
  source: string;
  /** Machine kind, e.g. "reached_ready", "earlier_stage", "stage_change", "routing_decision". */
  kind: string;
  title: string;
  detail: Record<string, JourneyDetailValue>;
}

export interface TicketJourney {
  application: {
    id: string;
    appNumber: number | null;
    candidateId: string;
    candidateName: string | null;
    jobTitle: string | null;
    company: string | null;
    listingPlatformId?: string | null;
    listingPlatformStatus?: string | null;
    listingPlatformSource?: string | null;
    applicationPlatformId?: string | null;
    applicationPlatformStatus?: string | null;
    sourceUrl?: string | null;
    applyUrl?: string | null;
    isActive?: boolean;
    applicationRoute?: import("./aiApplyQueueDisplay").ApplicationRouteProjection | null;
    applicationRoutesEnabled?: boolean;
    stage: string | null;
  };
  /** Latest time the ticket reached ready_for_application; null when history does not show it. */
  reachedReadyAt: string | null;
  /** Oldest first. Entries with kind "earlier_stage" happened before Ready for AE Application. */
  entries: JourneyEntry[];
  /** Tables that are not installed, so their entries are absent. */
  missing: string[];
}
