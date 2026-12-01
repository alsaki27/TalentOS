import { INTERVIEW_COUNT_STATUSES } from "@/lib/applicationDisplayStatus";
import { EASTERN_TIME_ZONE } from "@/lib/easternTime";
import { query, queryOne } from "@/server/db/neon";
import { INTERVIEW_ROUND_TYPES, numberInterviewStagesByType, type InterviewPreparationFile } from "@/lib/applicationInterviewPreparation";
import { listInterviewPreparationFiles } from "@/server/services/interviewPreparationFiles";
import { APPLICATION_INTERVIEW_ACCESS_SQL } from "@/lib/applicationInterviewAccess";

export type CandidatePortalStatus = "Applied" | "Screening" | "Interview" | "Offer" | "Rejected" | "Withdrawn";
export type CandidatePortalDateRange = "all" | "24h" | "7d" | "30d" | "90d" | "custom";
export type CandidatePortalResumeFilter = "all" | "ready" | "generating" | "unavailable";
export type CandidatePortalInterviewFilter = "all" | "upcoming" | "completed" | "cancelled" | "not_scheduled";
export type CandidatePortalSort = "submitted_at" | "updated_at" | "job_title" | "company_name" | "status" | "interview_at";

export interface CandidatePortalDashboardOptions {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  source?: string;
  dateRange?: CandidatePortalDateRange;
  dateFrom?: string;
  dateTo?: string;
  resumeStatus?: CandidatePortalResumeFilter;
  interviewStatus?: CandidatePortalInterviewFilter;
  needsAttention?: boolean;
  sort?: CandidatePortalSort;
  order?: "asc" | "desc";
}

export interface CandidatePortalApplication {
  id: string;
  status: string;
  public_status: { stage: string; label: string };
  submitted_at: string | null;
  updated_at: string | null;
  job: {
    id: string;
    title: string;
    company: string | null;
    location: string | null;
    source: string | null;
    source_url: string | null;
    salary_min: number | null;
    salary_max: number | null;
    salary_currency: string | null;
    salary_period: string | null;
    salary_range: string | null;
  } | null;
  resume: {
    id: string | null;
    status: CandidatePortalResumeFilter;
    title: string | null;
    version_label: string | null;
    generated_at: string | null;
  };
  next_action: string | null;
  follow_up_at: string | null;
  interview: { status: CandidatePortalInterviewFilter; scheduled_at: string | null; time_zone: string };
  needs_attention: boolean;
  application_date: string | null;
  application_resume_provided: boolean | null;
  missing_info: string[];
}

const INTERNAL_PIPELINE_STATUSES = new Set(["assigned", "stacked", "in_progress"]);
const STATUS_TO_DB_VALUES: Record<CandidatePortalStatus, string[]> = {
  Applied: ["applied"],
  Screening: ["replied"],
  Interview: INTERVIEW_COUNT_STATUSES,
  Offer: ["offer"],
  Rejected: ["rejected"],
  Withdrawn: ["withdrawn"],
};

const STATUS_META: Record<string, { stage: string; label: string }> = {
  applied: { stage: "submitted", label: "Applied" },
  replied: { stage: "interview", label: "Interview" },
  screening: { stage: "interview", label: "Interview" },
  interview: { stage: "interview", label: "Interview" },
  offer: { stage: "offer", label: "Offer" },
  rejected: { stage: "closed", label: "Rejected" },
  withdrawn: { stage: "closed", label: "Withdrawn" },
};

const SORT_COLUMNS: Record<CandidatePortalSort, string> = {
  submitted_at: "submitted_at",
  updated_at: "updated_at",
  job_title: "job_title",
  company_name: "company_name",
  status: "public_status_key",
  interview_at: "interview_at",
};

export function publicStatus(status: string) {
  return STATUS_META[status] ?? { stage: "submitted", label: "Applied" };
}

export interface CandidatePortalApplicationDetail {
  id: string;
  status: string;
  public_status: { stage: string; label: string };
  submitted_at: string | null;
  application_date: string | null;
  updated_at: string | null;
  job: CandidatePortalApplication["job"];
  resume: CandidatePortalApplication["resume"];
  application_resume_provided: boolean | null;
  missing_info: string[];
  next_action: string | null;
  follow_up_at: string | null;
  updates: { id: string; body: string; author: string; created_at: string | null }[];
  timeline: { id: string; label: string; from_label: string | null; to_label: string; created_at: string | null; time_zone: string | null; rescheduled: boolean;
    scheduled_at?: string | null; previous_scheduled_at?: string | null; previous_time_zone?: string | null }[];
  preparation_files?: InterviewPreparationFile[];
  interviews: {
    id: string;
    round_name: string;
    round_type?: "screening" | "interview";
    round_number: number;
    type_round_number?: number;
    scheduled_at: string | null;
    time_zone: string | null;
    duration_minutes: number | null;
    status: string;
    interview_format: "online" | "onsite" | null;
    location: string | null;
    meeting_link: string | null;
    preparation_notes?: string | null;
    mock_interview_taken: boolean | null;
    rescheduled: boolean;
    rescheduled_at: string | null;
    previous_scheduled_at: string | null;
    previous_time_zone: string | null;
    panel: string[];
  }[];
}

export interface CandidatePortalTrendPoint {
  bucket: string;
  count: number;
}

export interface CandidatePortalActionItem {
  id: string;
  type: "interview" | "follow_up";
  title: string;
  description: string;
  due_at: string | null;
  href: string;
}

export interface CandidatePortalInterview {
  id: string | null;
  application_id: string;
  job_id: string | null;
  job_title: string;
  company_name: string | null;
  location: string | null;
  job_location: string | null;
  job_posting_url: string | null;
  round_name: string;
  round_type?: "screening" | "interview";
  round_number: number;
  type_round_number?: number;
  scheduled_at: string | null;
  time_zone: string;
  duration_minutes: number | null;
  status: "upcoming" | "completed" | "cancelled" | "not_scheduled";
  interview_status: string | null;
  interview_format: "online" | "onsite" | null;
  meeting_link: string | null;
  rescheduled: boolean;
  panel: string[];
  visible_updates: { id: string; body: string; author: string; created_at: string | null }[];
}

export async function getCandidatePortalInterviews(candidateId: string): Promise<CandidatePortalInterview[]> {
  const rows = await query<any>(
    `SELECT
       s.id,
       a.id AS application_id,
       j.id AS job_id,
       COALESCE(j.title, 'Application interview') AS job_title,
       j.company AS company_name,
       j.location AS job_location,
       COALESCE(j.apply_url, j.source_url) AS job_posting_url,
       s.location,
       COALESCE(s.round_name, 'Interview') AS round_name,
       COALESCE(to_jsonb(s)->>'round_type', 'interview') AS round_type,
       COALESCE(s.round_number, 1) AS round_number,
       CASE WHEN s.id IS NULL THEN 1 ELSE (
         SELECT COUNT(*)::int FROM interview_schedules earlier
         WHERE earlier.application_id = a.id
           AND COALESCE(to_jsonb(earlier)->>'round_type', 'interview') = COALESCE(to_jsonb(s)->>'round_type', 'interview')
           AND earlier.round_number <= s.round_number
       ) END AS type_round_number,
       s.scheduled_at,
       s.time_zone,
       s.duration_minutes,
       s.status AS interview_status,
       s.interview_format,
       s.meeting_link,
       s.rescheduled_at,
       COALESCE(array_agg(DISTINCT p.display_name) FILTER (WHERE p.display_name IS NOT NULL), '{}') AS panel,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', update_row.id,
           'body', update_row.body,
           'author', update_row.author,
           'created_at', update_row.created_at
         ) ORDER BY update_row.created_at DESC)
         FROM (
           SELECT c.id, c.body, COALESCE(c.commenter_name, 'Skarion team') AS author, c.created_at
           FROM application_comments c
           WHERE c.application_id = a.id AND c.visible_to_candidate = true
           ORDER BY c.created_at DESC
           LIMIT 3
         ) update_row
       ), '[]'::jsonb) AS visible_updates
     FROM applications a
     LEFT JOIN jobs j ON j.id = a.job_id
     LEFT JOIN interview_schedules s ON s.application_id = a.id
     LEFT JOIN interview_panel_members pm ON pm.schedule_id = s.id
     LEFT JOIN profiles p ON p.user_id::text = pm.interviewer_id::text
     WHERE a.candidate_id = $1
       AND CASE WHEN a.ae_stage = 'applied' THEN 'applied' ELSE a.status END NOT IN ('assigned', 'stacked', 'in_progress')
       AND ${APPLICATION_INTERVIEW_ACCESS_SQL}
       -- Guarded: without "AND a.status IN (...)" this could never be true
       -- once ae_stage='applied' (set once, at AE hand-off), so an
       -- email-detected interview would never appear here even after the
       -- AI pipeline moved the application's real status to 'interview'.
       AND (s.id IS NOT NULL OR (CASE WHEN a.ae_stage = 'applied' AND a.status IN ('assigned', 'stacked', 'in_progress') THEN 'applied' ELSE a.status END) = 'interview')
     GROUP BY s.id, a.id, j.title, j.company, j.location, s.round_name, s.round_number,
              j.id, j.apply_url, j.source_url, s.location, s.scheduled_at, s.time_zone, s.duration_minutes,
              s.status, s.interview_format, s.meeting_link, s.rescheduled_at
     ORDER BY
       CASE
         WHEN LOWER(COALESCE(s.status, 'scheduled')) = 'cancelled' THEN 2
         WHEN s.scheduled_at IS NULL THEN 1
         WHEN LOWER(COALESCE(s.status, 'scheduled')) = 'completed' OR s.scheduled_at <= NOW() THEN 2
         ELSE 0
       END ASC,
       CASE WHEN s.scheduled_at > NOW() THEN s.scheduled_at END ASC NULLS LAST,
       CASE WHEN s.scheduled_at <= NOW() THEN s.scheduled_at END DESC NULLS LAST,
       s.round_number ASC,
       a.updated_at DESC
     LIMIT 100`,
    [candidateId],
  );

  return (rows ?? []).map((row: any) => {
    const rawStatus = String(row.interview_status || "scheduled").toLowerCase();
    const status = !row.id
      ? "not_scheduled"
      : rawStatus === "cancelled"
        ? "cancelled"
        : rawStatus === "completed"
          ? "completed"
          : !row.scheduled_at || Number.isNaN(new Date(row.scheduled_at).getTime())
            ? "not_scheduled"
            : new Date(row.scheduled_at).getTime() <= Date.now()
              ? "completed"
              : "upcoming";
    return {
      id: row.id ?? null,
      application_id: row.application_id,
      job_id: row.job_id ?? null,
      job_title: row.job_title,
      company_name: row.company_name,
      location: row.location,
      job_location: row.job_location,
      job_posting_url: row.job_posting_url,
      round_name: row.round_name,
      round_type: row.round_type === "screening" ? "screening" : "interview",
      round_number: Number(row.round_number ?? 1),
      type_round_number: Number(row.type_round_number ?? row.round_number ?? 1),
      scheduled_at: row.scheduled_at,
      time_zone: row.time_zone || "America/New_York",
      duration_minutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
      status,
      interview_status: row.interview_status,
      interview_format: row.interview_format === "online" || row.interview_format === "onsite" ? row.interview_format : null,
      meeting_link: row.meeting_link,
      rescheduled: Boolean(row.rescheduled_at),
      panel: Array.isArray(row.panel) ? row.panel : [],
      visible_updates: Array.isArray(row.visible_updates) ? row.visible_updates : [],
    };
  });
}

export async function getCandidatePortalApplicationDetail(candidateId: string, applicationId: string): Promise<CandidatePortalApplicationDetail | null> {
  const application = await queryOne<any>(
    `SELECT
       a.id,
       -- Guarded so a status the AI email-triage pipeline moved past
       -- 'applied' isn't masked back to "Applied" for display.
       CASE WHEN a.ae_stage = 'applied' AND a.status IN ('assigned', 'stacked', 'in_progress') THEN 'applied' ELSE a.status END AS status,
       CASE WHEN a.ae_stage = 'applied'
         THEN COALESCE(a.applied_at, a.ae_applied_at, a.created_at)
         ELSE COALESCE(a.applied_at, a.created_at)
       END AS submitted_at,
       a.applied_at AS application_date,
       a.updated_at,
       a.next_action,
       a.follow_up_at,
       j.id AS job_id,
       j.title AS job_title,
       j.company AS company_name,
       j.location,
       CASE WHEN a.source_type = 'custom_interview' THEN 'manual' ELSE j.source END AS source,
       j.salary_min,
       j.salary_max,
       j.salary_currency,
       j.salary_period,
       j.salary_range,
       COALESCE(j.apply_url, j.source_url) AS source_url,
       CASE WHEN a.source_type = 'custom_interview' THEN array_remove(ARRAY[
         CASE WHEN NULLIF(BTRIM(j.location), '') IS NULL THEN 'Location' END,
         CASE WHEN a.applied_at IS NULL THEN 'Applied date' END,
         CASE WHEN a.resume_id IS NULL AND NULLIF(a.resume_url, '') IS NULL THEN 'Resume' END,
         CASE WHEN NULLIF(COALESCE(j.apply_url, j.source_url), '') IS NULL THEN 'Job link' END
       ]::text[], NULL) ELSE '{}'::text[] END AS missing_info,
       CASE WHEN a.source_type = 'custom_interview' THEN (a.resume_id IS NOT NULL OR NULLIF(a.resume_url, '') IS NOT NULL) ELSE NULL END AS application_resume_provided,
       CASE WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
                  AND rv.application_id = a.id
                  AND rv.candidate_id = a.candidate_id
                  AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN rv.id ELSE NULL END AS resume_id,
       CASE WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
                  AND rv.application_id = a.id
                  AND rv.candidate_id = a.candidate_id
                  AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN 'ready'
            WHEN a.resume_generation_status IN ('queued', 'running', 'processing') THEN 'generating'
            ELSE 'unavailable' END AS resume_status,
       CASE WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
                  AND rv.application_id = a.id
                  AND rv.candidate_id = a.candidate_id
                  AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN COALESCE(rv.title, 'Tailored resume') ELSE NULL END AS resume_title,
       CASE WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
                  AND rv.application_id = a.id
                  AND rv.candidate_id = a.candidate_id
                  AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN rv.version_label ELSE NULL END AS resume_version_label,
       CASE WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
                  AND rv.application_id = a.id
                  AND rv.candidate_id = a.candidate_id
                  AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN COALESCE(rv.updated_at, rv.created_at) ELSE NULL END AS resume_generated_at,
       ${APPLICATION_INTERVIEW_ACCESS_SQL} AS can_access_interview_details
     FROM applications a
     LEFT JOIN jobs j ON j.id = a.job_id
     LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
     LEFT JOIN application_packets packet ON packet.application_id = a.id AND packet.final_resume_version_id = rv.id
     WHERE a.id = $1
       AND a.candidate_id = $2
       AND CASE WHEN a.ae_stage = 'applied' THEN 'applied' ELSE a.status END NOT IN ('assigned', 'stacked', 'in_progress')`,
    [applicationId, candidateId],
  );

  if (!application) return null;
  const canShowInterviewDetails = application.can_access_interview_details === true;

  // Destructure in the same order as the queries below: comments, interview
  // schedules, then application status events.
  const [comments, interviews, events] = await Promise.all([
    query<any>(
      `SELECT id, body, commenter_name, created_at
       FROM application_comments
       WHERE application_id = $1 AND visible_to_candidate = true
       ORDER BY created_at DESC LIMIT 100`,
      [applicationId],
    ),
    canShowInterviewDetails ? query<any>(
      `SELECT s.id, s.round_name, COALESCE(to_jsonb(s)->>'round_type', 'interview') AS round_type, s.round_number, s.scheduled_at, s.time_zone, s.duration_minutes, s.status, s.interview_format, s.location, s.meeting_link, s.rescheduled_at, s.created_at,
              to_jsonb(s)->>'preparation_notes' AS preparation_notes,
              (to_jsonb(s)->>'mock_interview_taken')::boolean AS mock_interview_taken,
              to_jsonb(s)->>'previous_scheduled_at' AS previous_scheduled_at,
              to_jsonb(s)->>'previous_time_zone' AS previous_time_zone,
              COALESCE(array_agg(DISTINCT p.display_name) FILTER (WHERE p.display_name IS NOT NULL), '{}') AS panel
       FROM interview_schedules s
       LEFT JOIN interview_panel_members pm ON pm.schedule_id = s.id
       LEFT JOIN profiles p ON p.user_id::text = pm.interviewer_id::text
       WHERE s.application_id = $1
       GROUP BY s.id
       ORDER BY COALESCE(s.scheduled_at, s.created_at) DESC NULLS LAST, s.round_number DESC, s.id`,
      [applicationId],
    ) : Promise.resolve([]),
    query<any>(
      `SELECT id, from_status, to_status, created_at
       FROM application_events
       WHERE application_id = $1
         AND to_status NOT IN ('assigned', 'stacked', 'in_progress')
         AND COALESCE(from_status, '') NOT IN ('assigned', 'stacked', 'in_progress')
       ORDER BY created_at DESC LIMIT 100`,
      [applicationId],
    ),
  ]);
  const numberedInterviews = numberInterviewStagesByType(interviews ?? []);

  const preparationFiles = canShowInterviewDetails ? await listInterviewPreparationFiles(applicationId, true).catch((error: { code?: string }) => {
    if (error.code === "42P01") return [];
    throw error;
  }) : [];

  const timeline: CandidatePortalApplicationDetail["timeline"] = (events ?? []).map((event) => ({
    id: event.id,
    label: event.to_status === "applied" ? "Application submitted" : publicStatus(event.to_status).label,
    from_label: event.from_status ? publicStatus(event.from_status).label : null,
    to_label: publicStatus(event.to_status).label,
    created_at: event.created_at,
    time_zone: null,
    rescheduled: false,
  }));

  if (application.resume_status === "ready" && application.resume_id) {
    timeline.push({
      id: `resume:${application.resume_id}`,
      label: "Tailored resume approved",
      from_label: null,
      to_label: "Resume ready",
      created_at: application.resume_generated_at,
      time_zone: null,
      rescheduled: false,
    });
  }

  for (const interview of numberedInterviews) {
    const status = String(interview.status || "scheduled").toLowerCase();
    const rescheduled = Boolean(interview.rescheduled_at) && status !== "cancelled";
    const label = status === "cancelled" ? "Interview cancelled" : status === "completed" ? "Interview completed"
      : status === "no_show" ? "Interview marked as no show" : rescheduled ? "Interview rescheduled"
      : interview.scheduled_at ? "Interview scheduled" : "Interview stage added";
    // round_name is always the literal "Interview", so showing it after
    // "Interview scheduled" just repeated the word - the stage number is
    // what actually distinguishes one entry from another.
    timeline.push({
      id: `interview:${interview.id}`,
      label: `${label} · ${INTERVIEW_ROUND_TYPES[interview.round_type === "screening" ? "screening" : "interview"]} ${interview.type_round_number}`,
      from_label: null,
      to_label: status,
      created_at: interview.rescheduled_at ?? interview.scheduled_at ?? interview.created_at,
      // Interview entries carry their own zone so the Progress list can show the
      // time the interview was scheduled in, not the viewer's browser zone.
      time_zone: interview.time_zone ?? (interview.scheduled_at ? EASTERN_TIME_ZONE : null),
      rescheduled,
      scheduled_at: interview.scheduled_at,
      previous_scheduled_at: interview.previous_scheduled_at,
      previous_time_zone: interview.previous_time_zone,
    });
  }

  timeline.sort((left, right) => {
    const leftTime = left.created_at ? new Date(left.created_at).getTime() : 0;
    const rightTime = right.created_at ? new Date(right.created_at).getTime() : 0;
    return rightTime - leftTime;
  });

  return {
    id: application.id,
    status: application.status,
    public_status: publicStatus(application.status),
    submitted_at: application.submitted_at,
    updated_at: application.updated_at,
    application_date: application.application_date,
    job: application.job_id
      ? { id: application.job_id, title: application.job_title ?? "Unknown role", company: application.company_name, location: application.location, source: application.source, source_url: application.source_url, salary_min: application.salary_min == null ? null : Number(application.salary_min), salary_max: application.salary_max == null ? null : Number(application.salary_max), salary_currency: application.salary_currency, salary_period: application.salary_period, salary_range: application.salary_range }
      : null,
    application_resume_provided: application.application_resume_provided,
    missing_info: Array.isArray(application.missing_info) ? application.missing_info : [],
    resume: { id: application.resume_id, status: application.resume_status, title: application.resume_title, version_label: application.resume_version_label, generated_at: application.resume_generated_at },
    next_action: application.next_action,
    follow_up_at: application.follow_up_at,
    updates: (comments ?? []).map((comment) => ({ id: comment.id, body: comment.body, author: comment.commenter_name || "Skarion team", created_at: comment.created_at })),
    timeline,
    preparation_files: preparationFiles,
    interviews: numberedInterviews.map((interview) => ({
      id: interview.id,
      round_name: interview.round_name,
      round_type: interview.round_type === "screening" ? "screening" : "interview",
      round_number: Number(interview.round_number ?? 1),
      type_round_number: interview.type_round_number,
      scheduled_at: interview.scheduled_at,
      time_zone: interview.time_zone ?? (interview.scheduled_at ? EASTERN_TIME_ZONE : null),
      duration_minutes: interview.duration_minutes == null ? null : Number(interview.duration_minutes),
      status: interview.status || "scheduled",
      interview_format: interview.interview_format === "online" || interview.interview_format === "onsite" ? interview.interview_format : null,
      location: interview.location,
      meeting_link: interview.meeting_link,
      preparation_notes: interview.preparation_notes,
      mock_interview_taken: interview.mock_interview_taken ?? null,
      previous_scheduled_at: interview.previous_scheduled_at,
      previous_time_zone: interview.previous_time_zone,
      rescheduled: Boolean(interview.rescheduled_at),
      rescheduled_at: interview.rescheduled_at,
      panel: Array.isArray(interview.panel) ? interview.panel : [],
    })),
  };
}

function normalizePage(value: number | undefined, fallback: number, max: number) {
  return Math.min(max, Math.max(1, Number.isFinite(value) ? Math.floor(value as number) : fallback));
}

function normalizePageSize(value: number | undefined) {
  return Math.min(50, Math.max(5, Number.isFinite(value) ? Math.floor(value as number) : 10));
}

function buildBaseCte() {
  return `
    WITH candidate_apps AS (
      SELECT
        a.id,
        -- Guarded so a status the AI email-triage pipeline moved past
        -- 'applied' isn't masked back to "Applied" for display.
        CASE WHEN a.ae_stage = 'applied' AND a.status IN ('assigned', 'stacked', 'in_progress') THEN 'applied' ELSE a.status END AS status,
        CASE WHEN a.ae_stage = 'applied'
          THEN COALESCE(a.applied_at, a.ae_applied_at, a.created_at)
          ELSE COALESCE(a.applied_at, a.created_at)
        END AS submitted_at,
        a.applied_at AS application_date,
        a.updated_at,
        a.next_action,
        a.follow_up_at,
        a.resume_generation_status,
        j.salary_min,
        j.salary_max,
        j.salary_currency,
        j.salary_period,
        j.salary_range,
        j.id AS job_id,
        j.title AS job_title,
        j.company AS company_name,
        j.location,
        CASE WHEN a.source_type = 'custom_interview' THEN 'manual' ELSE j.source END AS source,
        COALESCE(j.apply_url, j.source_url) AS source_url,
        CASE WHEN a.source_type = 'custom_interview' THEN array_remove(ARRAY[
          CASE WHEN NULLIF(BTRIM(j.location), '') IS NULL THEN 'Location' END,
          CASE WHEN a.applied_at IS NULL THEN 'Applied date' END,
          CASE WHEN a.resume_id IS NULL AND NULLIF(a.resume_url, '') IS NULL THEN 'Resume' END,
          CASE WHEN NULLIF(COALESCE(j.apply_url, j.source_url), '') IS NULL THEN 'Job link' END
        ]::text[], NULL) ELSE '{}'::text[] END AS missing_info,
        CASE WHEN a.source_type = 'custom_interview' THEN (a.resume_id IS NOT NULL OR NULLIF(a.resume_url, '') IS NOT NULL) ELSE NULL END AS application_resume_provided,
        interview.id AS interview_id,
        interview.scheduled_at AS interview_at,
        interview.time_zone AS interview_time_zone,
        CASE
          WHEN interview.id IS NULL THEN 'not_scheduled'
          WHEN LOWER(COALESCE(interview.status, 'scheduled')) = 'cancelled' THEN 'cancelled'
          WHEN LOWER(COALESCE(interview.status, 'scheduled')) = 'completed' OR interview.scheduled_at < NOW() THEN 'completed'
          ELSE 'upcoming'
        END AS interview_status,
        CASE
          WHEN (
            a.follow_up_at IS NOT NULL
            AND a.follow_up_at <= CURRENT_DATE + INTERVAL '7 days'
            AND CASE WHEN a.ae_stage = 'applied' THEN 'applied' ELSE a.status END NOT IN ('rejected', 'withdrawn')
          ) OR (
            interview.id IS NOT NULL
            AND LOWER(COALESCE(interview.status, 'scheduled')) NOT IN ('cancelled', 'completed')
            AND interview.scheduled_at >= NOW()
            AND interview.scheduled_at <= NOW() + INTERVAL '14 days'
          ) THEN TRUE ELSE FALSE
        END AS needs_attention,
        CASE
          WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
               AND rv.application_id = a.id
               AND rv.candidate_id = a.candidate_id
               AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN rv.id
          ELSE NULL
        END AS resume_id,
        CASE
          WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
               AND rv.application_id = a.id
               AND rv.candidate_id = a.candidate_id
               AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN 'ready'
          WHEN a.resume_generation_status IN ('queued', 'running', 'processing') THEN 'generating'
          ELSE 'unavailable'
        END AS resume_status,
        CASE
          WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
               AND rv.application_id = a.id
               AND rv.candidate_id = a.candidate_id
               AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN COALESCE(rv.title, 'Tailored resume')
          ELSE NULL
        END AS resume_title,
        CASE
          WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
               AND rv.application_id = a.id
               AND rv.candidate_id = a.candidate_id
               AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN rv.version_label
          ELSE NULL
        END AS resume_version_label,
        CASE
          WHEN a.resume_generation_status = 'ready' AND rv.id IS NOT NULL
               AND rv.application_id = a.id
               AND rv.candidate_id = a.candidate_id
               AND (rv.status IN ('approved', 'final') OR packet.packet_status IN ('approved', 'sent')) THEN COALESCE(rv.updated_at, rv.created_at)
          ELSE NULL
        END AS resume_generated_at,
        -- Same guard as the status column above - otherwise this feeds
        -- statusCounts/the status filter and would keep counting an
        -- email-detected interview/offer/rejection as "Applied".
        CASE WHEN a.ae_stage = 'applied' AND a.status IN ('assigned', 'stacked', 'in_progress') THEN 'applied' ELSE a.status END AS public_status_key
      FROM applications a
      LEFT JOIN jobs j ON j.id = a.job_id
      LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
      LEFT JOIN application_packets packet ON packet.application_id = a.id AND packet.final_resume_version_id = rv.id
      LEFT JOIN LATERAL (
        SELECT s.id, s.scheduled_at, s.time_zone, s.status
        FROM interview_schedules s
        WHERE s.application_id = a.id
        ORDER BY s.scheduled_at ASC NULLS LAST, s.round_number ASC
        LIMIT 1
      ) interview ON TRUE
      WHERE a.candidate_id = $1
        AND CASE WHEN a.ae_stage = 'applied' THEN 'applied' ELSE a.status END NOT IN ('assigned', 'stacked', 'in_progress')
    )
  `;
}

function buildFilters(options: CandidatePortalDashboardOptions) {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.search?.trim()) {
    params.push(`%${options.search.trim()}%`);
    const placeholder = `$${params.length + 1}`;
    conditions.push(`(job_title ILIKE ${placeholder} OR company_name ILIKE ${placeholder} OR location ILIKE ${placeholder})`);
  }

  const status = options.status as CandidatePortalStatus | undefined;
  if (status && STATUS_TO_DB_VALUES[status]) {
    params.push(STATUS_TO_DB_VALUES[status]);
    conditions.push(`public_status_key = ANY($${params.length + 1}::text[])`);
  }

  if (options.source?.trim()) {
    params.push(options.source.trim());
    conditions.push(`LOWER(COALESCE(source, 'unknown')) = LOWER($${params.length + 1})`);
  }

  if (options.resumeStatus && options.resumeStatus !== "all") {
    params.push(options.resumeStatus);
    conditions.push(`resume_status = $${params.length + 1}`);
  }

  if (options.interviewStatus && options.interviewStatus !== "all") {
    params.push(options.interviewStatus);
    conditions.push(`interview_status = $${params.length + 1}`);
  }

  if (options.needsAttention) conditions.push("needs_attention = TRUE");

  const range = ["all", "24h", "7d", "30d", "90d", "custom"].includes(options.dateRange ?? "all")
    ? options.dateRange ?? "all"
    : "all";
  if (range === "custom") {
    if (options.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(options.dateFrom)) {
      params.push(`${options.dateFrom}T00:00:00.000Z`);
      conditions.push(`submitted_at >= $${params.length + 1}::timestamptz`);
    }
    if (options.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(options.dateTo)) {
      params.push(`${options.dateTo}T23:59:59.999Z`);
      conditions.push(`submitted_at <= $${params.length + 1}::timestamptz`);
    }
  } else if (range !== "all") {
    const interval = range === "24h" ? "24 hours" : range === "7d" ? "7 days" : range === "30d" ? "30 days" : "90 days";
    conditions.push(`submitted_at >= NOW() - INTERVAL '${interval}'`);
  }

  return {
    sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

export async function buildCandidatePortalDashboardPage(
  candidateId: string,
  candidateName: string,
  options: CandidatePortalDashboardOptions = {},
) {
  const pageSize = normalizePageSize(options.pageSize);
  const requestedPage = normalizePage(options.page, 1, Number.MAX_SAFE_INTEGER);
  const sort = options.sort && SORT_COLUMNS[options.sort] ? options.sort : "submitted_at";
  const order = options.order === "asc" ? "ASC" : "DESC";
  const baseCte = buildBaseCte();
  const filter = buildFilters(options);
  const filterParams = [candidateId, ...filter.params];
  const filterSql = filter.sql;
  const sortColumn = SORT_COLUMNS[sort];

  const [countRow, rows, statusRows, sourceRows, totalRow, readyResumeRow, hourlyRows, dailyRows, monthlyRows, actionRows] = await Promise.all([
    queryOne<{ count: string }>(`${baseCte} SELECT COUNT(*)::text AS count FROM candidate_apps ${filterSql}`, filterParams),
    query<any>(
      `${baseCte}
       SELECT * FROM candidate_apps ${filterSql}
       ORDER BY ${sortColumn} ${order} NULLS LAST, id DESC
       OFFSET $${filterParams.length + 1} LIMIT $${filterParams.length + 2}`,
      [...filterParams, (requestedPage - 1) * pageSize, pageSize],
    ),
    query<{ public_status_key: string; count: string }>(
      `${baseCte} SELECT public_status_key, COUNT(*)::text AS count FROM candidate_apps GROUP BY public_status_key`,
      [candidateId],
    ).catch(() => []),
    query<{ source: string | null; count: string }>(
      `${baseCte} SELECT COALESCE(source, 'unknown') AS source, COUNT(*)::text AS count FROM candidate_apps GROUP BY COALESCE(source, 'unknown') ORDER BY COUNT(*) DESC`,
      [candidateId],
    ),
    queryOne<{ count: string }>(`${baseCte} SELECT COUNT(*)::text AS count FROM candidate_apps`, [candidateId]),
    queryOne<{ count: string }>(`${baseCte} SELECT COUNT(*)::text AS count FROM candidate_apps WHERE resume_status = 'ready'`, [candidateId]),
    query<{ bucket: string; count: string }>(
      `${baseCte}, buckets AS (
         SELECT generate_series(date_trunc('hour', NOW() - INTERVAL '23 hours'), date_trunc('hour', NOW()), INTERVAL '1 hour') AS bucket
       )
       SELECT to_char(b.bucket, 'YYYY-MM-DD"T"HH24:MI:SSOF') AS bucket, COUNT(a.id)::text AS count
       FROM buckets b
       LEFT JOIN candidate_apps a ON a.submitted_at >= b.bucket AND a.submitted_at < b.bucket + INTERVAL '1 hour'
       GROUP BY b.bucket ORDER BY b.bucket`,
      [candidateId],
    ),
    query<{ bucket: string; count: string }>(
      `${baseCte}, buckets AS (
         SELECT generate_series(date_trunc('day', NOW() - INTERVAL '6 days'), date_trunc('day', NOW()), INTERVAL '1 day') AS bucket
       )
       SELECT to_char(b.bucket, 'YYYY-MM-DD') AS bucket, COUNT(a.id)::text AS count
       FROM buckets b
       LEFT JOIN candidate_apps a ON a.submitted_at >= b.bucket AND a.submitted_at < b.bucket + INTERVAL '1 day'
       GROUP BY b.bucket ORDER BY b.bucket`,
      [candidateId],
    ),
    query<{ bucket: string; count: string }>(
      `${baseCte}, buckets AS (
         SELECT generate_series(date_trunc('month', NOW()) - INTERVAL '5 months', date_trunc('month', NOW()), INTERVAL '1 month') AS bucket
       )
       SELECT to_char(b.bucket, 'YYYY-MM') AS bucket, COUNT(a.id)::text AS count
       FROM buckets b
       LEFT JOIN candidate_apps a ON a.submitted_at >= b.bucket AND a.submitted_at < b.bucket + INTERVAL '1 month'
       GROUP BY b.bucket ORDER BY b.bucket`,
      [candidateId],
    ),
    query<any>(
      `SELECT * FROM (
         SELECT a.id::text AS id, 'follow_up' AS type, 'Check in on your application' AS title,
                COALESCE(j.company, 'the employer') || ' · ' || COALESCE(j.title, 'your application') AS description,
                a.follow_up_at::timestamptz AS due_at
         FROM applications a
         LEFT JOIN jobs j ON j.id = a.job_id
         WHERE a.candidate_id = $1
           AND a.follow_up_at IS NOT NULL
           AND a.follow_up_at <= CURRENT_DATE + INTERVAL '7 days'
           AND CASE WHEN a.ae_stage = 'applied' THEN 'applied' ELSE a.status END NOT IN ('assigned', 'stacked', 'in_progress', 'rejected', 'withdrawn')
         UNION ALL
         SELECT a.id::text || ':' || s.id::text AS id, 'interview' AS type,
                'Prepare for ' || COALESCE(s.round_name, 'your interview') AS title,
                COALESCE(j.company, 'the employer') || ' · ' || COALESCE(j.title, 'your application') AS description,
                s.scheduled_at AS due_at
         FROM applications a
         JOIN interview_schedules s ON s.application_id = a.id
         LEFT JOIN jobs j ON j.id = a.job_id
         WHERE a.candidate_id = $1
           AND s.scheduled_at >= NOW()
           AND s.scheduled_at <= NOW() + INTERVAL '14 days'
           AND COALESCE(s.status, 'scheduled') NOT IN ('cancelled', 'completed')
       ) action_items
       ORDER BY due_at ASC NULLS LAST LIMIT 20`,
      [candidateId],
    ).catch(() => []),
  ]);

  const total = Number(countRow?.count ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rawRows = page === requestedPage
    ? rows ?? []
    : await query<any>(
        `${baseCte}
         SELECT * FROM candidate_apps ${filterSql}
         ORDER BY ${sortColumn} ${order} NULLS LAST, id DESC
         OFFSET $${filterParams.length + 1} LIMIT $${filterParams.length + 2}`,
        [...filterParams, (page - 1) * pageSize, pageSize],
      );

  const currentStatusCounts: Record<string, number> = { Applied: 0, Interview: 0, Offer: 0, Rejected: 0, Withdrawn: 0 };
  const statusCounts: Record<string, number> = { Applied: 0, Interview: 0, Offer: 0, Rejected: 0, Withdrawn: 0 };
  for (const row of statusRows ?? []) {
    const label = publicStatus(row.public_status_key).label;
    statusCounts[label] = (statusCounts[label] ?? 0) + Number(row.count ?? 0);
    currentStatusCounts[label] = (currentStatusCounts[label] ?? 0) + Number(row.count ?? 0);
    if (["Offer", "Rejected", "Withdrawn"].includes(label)) statusCounts.Interview += Number(row.count ?? 0);
  }

  const sourceCounts: Record<string, number> = {};
  for (const row of sourceRows ?? []) sourceCounts[row.source ?? "unknown"] = Number(row.count ?? 0);

  const trend = (rows: { bucket: string; count: string }[] | null | undefined): CandidatePortalTrendPoint[] =>
    (rows ?? []).map((row) => ({ bucket: row.bucket, count: Number(row.count ?? 0) }));

  const actionItems: CandidatePortalActionItem[] = (actionRows ?? []).map((row: any) => ({
    id: row.id,
    type: row.type === "interview" ? "interview" : "follow_up",
    title: row.title,
    description: row.description,
    due_at: row.due_at,
    href: `/portal/applications/${String(row.id).split(":")[0]}`,
  }));

  const applications: CandidatePortalApplication[] = rawRows.map((row: any) => ({
    id: row.id,
    status: row.status,
    public_status: publicStatus(row.status),
    submitted_at: row.submitted_at,
    application_date: row.application_date,
    application_resume_provided: row.application_resume_provided,
    updated_at: row.updated_at,
    job: row.job_id
      ? { id: row.job_id, title: row.job_title ?? "Unknown role", company: row.company_name, location: row.location, source: row.source, source_url: row.source_url, salary_min: row.salary_min == null ? null : Number(row.salary_min), salary_max: row.salary_max == null ? null : Number(row.salary_max), salary_currency: row.salary_currency, salary_period: row.salary_period, salary_range: row.salary_range }
      : null,
    resume: {
      id: row.resume_id,
      status: row.resume_status,
      title: row.resume_title,
      version_label: row.resume_version_label,
      generated_at: row.resume_generated_at,
    },
    next_action: row.next_action,
    follow_up_at: row.follow_up_at,
    interview: { status: row.interview_status, scheduled_at: row.interview_at, time_zone: row.interview_time_zone || "America/New_York" },
    needs_attention: Boolean(row.needs_attention),
    missing_info: Array.isArray(row.missing_info) ? row.missing_info : [],
  }));

  return {
    name: candidateName,
    summary: {
      totalApplications: Number(totalRow?.count ?? 0),
      activeApplications: currentStatusCounts.Applied + currentStatusCounts.Interview,
      interviews: statusCounts.Interview,
      offers: statusCounts.Offer,
      resumesReady: Number(readyResumeRow?.count ?? 0),
    },
    applications,
    total,
    page,
    pageSize,
    totalPages,
    statusCounts,
    sourceCounts,
    trend: { hourly24h: trend(hourlyRows), daily7d: trend(dailyRows), monthly6m: trend(monthlyRows) },
    actionItems,
  };
}
