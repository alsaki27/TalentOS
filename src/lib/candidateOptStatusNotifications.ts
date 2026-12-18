import { formatOptCalendarDate, optApprovalStartDate, optDurationLabel, optEndDate, type OptTrackerSettings } from "@/lib/candidateOptStatus";
import { query } from "@/server/db/neon";
import { CANDIDATE_IS_CITIZEN_SQL } from "@/server/repositories/candidatesRepository";

/** Notify active staff when a saved approval defines a countdown. */
export async function notifyTeamOfOptApproval(opts: {
  candidateId: string;
  candidateName: string;
  approvalDate: string;
  tracker: OptTrackerSettings;
}): Promise<void> {
  const startDate = optApprovalStartDate(opts.approvalDate);
  const endDate = optEndDate(opts.approvalDate, opts.tracker);
  if (!startDate || !endDate) return;

  const duration = optDurationLabel(opts.tracker);
  const title = `${opts.tracker.country} ${duration} OPT countdown: ${opts.candidateName} (${opts.approvalDate})`;
  const body = `Approval recorded: ${formatOptCalendarDate(opts.approvalDate, "en-US")}. The ${duration} countdown starts on ${formatOptCalendarDate(startDate, "en-US")} and reaches 0 on ${formatOptCalendarDate(endDate, "en-US")}.`;

  await query(
    `INSERT INTO notifications (user_id, type, title, body, link, entity_type, entity_id)
     SELECT p.user_id::text, 'warning', $1, $2, $3, 'candidate_opt_status', $4
       FROM profiles p
      WHERE p.is_active = true
        AND EXISTS (SELECT 1 FROM candidates c WHERE c.id = $4 AND ${CANDIDATE_IS_CITIZEN_SQL} IS NOT TRUE)
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
           WHERE n.user_id = p.user_id::text
             AND n.type = 'warning'
             AND n.title = $1
             AND n.entity_type = 'candidate_opt_status'
             AND n.entity_id = $4
        )
     ON CONFLICT DO NOTHING`,
    [title, body, `/candidates/${opts.candidateId}?tab=OPT%20Status`, opts.candidateId],
  );
}
