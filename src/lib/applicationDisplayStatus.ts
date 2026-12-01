// Shared "raw application status -> dashboard display bucket" mapping, used
// by both /api/candidate-dashboard (all-candidates view) and
// /api/candidates/[id]/applications/dashboard (per-candidate Applications
// tab) so the two surfaces can never drift out of agreement on what counts
// as what - they were previously two independent copies of this exact
// table.
//
// Bug fixed here: 'assigned' / 'stacked' / 'in_progress' (an application an
// AE has picked up but not yet actually applied) were bucketed into
// "Applied", the same bucket as a genuinely-applied application - so the
// dashboard's "Applied" count was really "applied or still being worked",
// nearly equal to the grand total. They now bucket into "In Progress"
// instead. Outcomes remain distinct current-status buckets, while Interview
// also includes outcomes reached after an application was submitted.
export const DISPLAY_GROUPS: Record<string, string> = {
  applied: "Applied",
  replied: "Interview",
  screening: "Interview",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  assigned: "In Progress",
  stacked: "In Progress",
  in_progress: "In Progress",
};

// Inverse of DISPLAY_GROUPS: display group -> raw status/ae_stage values
// that belong to it, so a "statusGroup" filter can be pushed into SQL.
export const STATUSES_BY_GROUP: Record<string, string[]> = {};
for (const rawStatusKey in DISPLAY_GROUPS) {
  const groupName = DISPLAY_GROUPS[rawStatusKey];
  if (!STATUSES_BY_GROUP[groupName]) STATUSES_BY_GROUP[groupName] = [];
  STATUSES_BY_GROUP[groupName].push(rawStatusKey);
}

// The computed "display status" every filter/sort/count query must agree on:
// applications marked applied via ae_stage collapse to the raw "applied"
// status regardless of the legacy a.status value underneath - but only while
// the AE pipeline itself is what set ae_stage='applied'. Without the
// "AND a.status IN (...)" guard, an application the AI email-triage pipeline
// later moved to e.g. 'interview' would still display as "Applied" forever,
// since ae_stage stays 'applied' from the original AE hand-off and this
// expression would keep masking the real status underneath it.
export const STATUS_EXPR = "(CASE WHEN a.ae_stage = 'applied' AND a.status IN ('assigned', 'stacked', 'in_progress') THEN 'applied' ELSE a.status END)";

export const INTERVIEW_COUNT_STATUSES = ["replied", "screening", "interview", "offer", "rejected", "withdrawn"];

/** Zero-initialized display-bucket counts, so every dashboard filter box always has a value, never appears only when non-zero. */
export function emptyStatusCounts(): Record<string, number> {
  return { Applied: 0, "In Progress": 0, Interview: 0, Offer: 0, Rejected: 0, Withdrawn: 0 };
}

export interface ApplicationStatusCountRow {
  status: string;
  application_stage: string | null;
  has_active_interview: boolean;
  has_interview_history?: boolean;
  source_type?: string | null;
}

/** Interview is cumulative. Other buckets reflect the current saved status. */
export function countApplicationStatusRows(rows: ApplicationStatusCountRow[]): Record<string, number> {
  const counts = emptyStatusCounts();
  for (const row of rows) {
    const group = applicationDashboardStatusGroup(row.status, row.application_stage, row.has_active_interview, row.source_type);
    if (Object.prototype.hasOwnProperty.call(counts, group)) counts[group] += 1;
    if (["Offer", "Rejected", "Withdrawn"].includes(group)) counts.Interview += 1;
  }
  return counts;
}

/** Shared application-page bucket logic for dashboard counts and candidate cards. */
export function applicationDashboardStatusGroup(
  status: string,
  applicationStage: string | null,
  _hasActiveInterview: boolean,
  _sourceType?: string | null,
): string {
  return DISPLAY_GROUPS[status] || DISPLAY_GROUPS[applicationStage ?? ""] || status;
}
