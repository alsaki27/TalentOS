import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserContext, ALL_USER_ROLES } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { DISPLAY_GROUPS, INTERVIEW_COUNT_STATUSES, STATUSES_BY_GROUP, emptyStatusCounts } from "@/lib/applicationDisplayStatus";

export const dynamic = "force-dynamic";

// This is an editable application-status table, so its read path must return
// the exact value written by PATCH /api/applications/:id. STATUS_EXPR is a
// legacy reporting projection that can turn assigned/stacked/in_progress back
// into "applied" whenever ae_stage is still "applied"; using it here made a
// successful status save appear to revert after a refresh.
const EDITABLE_STATUS_EXPR = "a.status";

// Escapes ILIKE wildcard/escape characters in free-text search input so a
// literal "%", "_", or "\" the user typed is matched literally, not as a
// pattern operator.
function escapeLikeTerm(term: string): string {
  return term.replace(/[\\%_]/g, function (ch) { return "\\" + ch; });
}

interface DashboardRow {
  application_id: string;
  status: string;
  source_type: string | null;
  ae_stage: string;
  priority: string | null;
  applied_at: string | null;
  follow_up_at: string | null;
  next_action: string | null;
  candidate_id: string;
  candidate_name: string;
  candidate_timezone: string | null;
  job_id: string;
  job_title: string;
  company_name: string;
  company_website: string | null;
  job_source: string;
  source_url: string | null;
  location: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  eligibility_restricted: boolean | null;
  requires_citizenship: boolean | null;
  citizenship_countries: string[] | null;
  export_control_restricted: boolean | null;
  eligibility_restriction_evidence: string | null;
  fit_score: number | null;
  recommendation: string | null;
  tailored_resume_version_id: string | null;
  sharepoint_resume_url: string | null;
  resume_id: string | null;
  application_resume_url: string | null;
  application_resume_filename: string | null;
  interview_scheduled_at: string | null;
  interview_time_zone: string | null;
  interview_format: "online" | "onsite" | null;
  interview_stages: { round_number: number; round_type?: "screening" | "interview"; scheduled_at: string | null; time_zone: string | null; interview_format: "online" | "onsite" | null; status: string; notes: string | null; rescheduled_at: string | null }[] | null;
}

interface CandidateOption {
  id: string;
  name: string;
  application_count: number;
}

export async function GET(req: NextRequest) {
  var currentUser = await getCurrentUserContext();
  if (!currentUser) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!ALL_USER_ROLES.includes(currentUser.profile.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  var url = new URL(req.url);
  var candidateId = url.searchParams.get("candidateId") || "";
  var search = (url.searchParams.get("search") || "").trim();
  var statusGroup = url.searchParams.get("statusGroup") || "";
  var source = url.searchParams.get("source") || "";
  var page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  var pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize") || "25", 10) || 25));
  var sort = url.searchParams.get("sort") || "applied_at";
  var order = url.searchParams.get("order") || "desc";

  var allowedSort = ["company_name", "job_title", "applied_at", "status", "candidate_name"];
  if (allowedSort.indexOf(sort) === -1) sort = "applied_at";
  if (order !== "asc" && order !== "desc") order = "desc";

  // SQL expression per sortable column - kept as expressions (not output
  // aliases) so ORDER BY is unambiguous regardless of how Postgres resolves
  // alias vs. column-name precedence.
  var sortExpressions: Record<string, string> = {
    company_name: "j.company",
    job_title: "j.title",
    applied_at: "COALESCE(a.applied_at, CASE WHEN a.ae_stage = 'applied' THEN a.ae_applied_at END)",
    status: EDITABLE_STATUS_EXPR,
    candidate_name: "c.name",
  };

  try {
    // Fetch candidates with application counts
    var candidates = await query<CandidateOption>(
      `SELECT c.id, c.name, COUNT(a.id)::int AS application_count
       FROM candidates c
       JOIN applications a ON a.candidate_id = c.id
       WHERE c.status = 'active'
       GROUP BY c.id, c.name
       HAVING COUNT(a.id) > 0
       ORDER BY c.name ASC`
    );

    // Shared candidate scope for the two aggregate count queries below - the
    // status/source breakdown charts always reflect the full picture for the
    // selected candidate (or everyone), independent of the active
    // search/statusGroup/source table filters.
    var candidateWhere = "";
    var candidateParams: unknown[] = [];
    if (candidateId) {
      candidateWhere = " WHERE a.candidate_id = $1";
      candidateParams.push(candidateId);
    }

    var statusCountRows = await query<{ raw_status: string; n: number }>(
      `SELECT ${EDITABLE_STATUS_EXPR} AS raw_status, COUNT(*)::int AS n
         FROM applications a
         JOIN jobs j ON a.job_id = j.id
       ${candidateWhere}
       GROUP BY 1`,
      candidateParams
    );
    var sourceCountRows = await query<{ src: string; n: number }>(
      `SELECT CASE WHEN a.source_type = 'custom_interview' THEN 'custom_interview' ELSE LOWER(COALESCE(j.source, 'unknown')) END AS src, COUNT(*)::int AS n
         FROM applications a
         JOIN jobs j ON a.job_id = j.id
       ${candidateWhere}
       GROUP BY 1`,
      candidateParams
    );

    var statusCounts: Record<string, number> = emptyStatusCounts();
    var currentStatusCounts = emptyStatusCounts();
    for (var sRow of statusCountRows) {
      var group = DISPLAY_GROUPS[sRow.raw_status] || sRow.raw_status;
      statusCounts[group] = (statusCounts[group] || 0) + sRow.n;
      currentStatusCounts[group] = (currentStatusCounts[group] || 0) + sRow.n;
      if (["Offer", "Rejected", "Withdrawn"].includes(group)) statusCounts.Interview += sRow.n;
    }
    var sourceCounts: Record<string, number> = {};
    for (var srcRow of sourceCountRows) sourceCounts[srcRow.src] = srcRow.n;

    // Build the filtered/sorted/paginated applications query entirely in SQL
    // - search, status, and source all push down into the WHERE clause
    // instead of pulling every matching row into memory and filtering in JS.
    var whereClause = "WHERE 1=1";
    var params: unknown[] = [];

    if (candidateId) {
      whereClause += " AND a.candidate_id = $" + (params.length + 1);
      params.push(candidateId);
    }

    if (search) {
      var searchIdx = params.length + 1;
      whereClause +=
        " AND (j.company ILIKE $" + searchIdx +
        " OR j.title ILIKE $" + searchIdx +
        " OR j.location ILIKE $" + searchIdx +
        " OR c.name ILIKE $" + searchIdx + " ESCAPE '\\')";
      params.push("%" + escapeLikeTerm(search) + "%");
    }

    if (statusGroup) {
      var rawStatuses = statusGroup === "Interview" || statusGroup === "Screening" ? INTERVIEW_COUNT_STATUSES : STATUSES_BY_GROUP[statusGroup] || [];
      if (rawStatuses.length) {
        whereClause += " AND " + EDITABLE_STATUS_EXPR + " = ANY($" + (params.length + 1) + ")";
        params.push(rawStatuses);
      } else {
        whereClause += " AND 1=0";
      }
    }

    if (source) {
      whereClause += " AND (CASE WHEN a.source_type = 'custom_interview' THEN 'custom_interview' ELSE LOWER(j.source) END) = LOWER($" + (params.length + 1) + ")";
      params.push(source);
    }

    var orderSql = sortExpressions[sort] + " " + (order === "asc" ? "ASC" : "DESC") + " NULLS LAST";
    var limitIdx = params.length + 1;
    var offsetIdx = params.length + 2;
    params.push(pageSize, (page - 1) * pageSize);

    var rows = await query<DashboardRow & { total_count: number }>(
      `SELECT
        a.id AS application_id,
        ${EDITABLE_STATUS_EXPR} AS status,
        a.source_type,
        a.ae_stage,
        a.priority,
        COALESCE(a.applied_at, CASE WHEN a.ae_stage = 'applied' THEN a.ae_applied_at END) AS applied_at,
        a.follow_up_at, a.next_action, a.tailored_resume_version_id,
        a.resume_id, a.resume_url AS application_resume_url, a.resume_filename AS application_resume_filename,
        a.candidate_id, c.name AS candidate_name, c.timezone AS candidate_timezone,
        j.id AS job_id, j.title AS job_title, j.company AS company_name,
        j.company_website,
        j.source AS job_source,
        COALESCE(j.apply_url, j.source_url) AS source_url,
        j.location,
        j.salary_min, j.salary_max, j.salary_currency,
        j.eligibility_restricted, j.requires_citizenship, j.citizenship_countries,
        j.export_control_restricted, j.eligibility_restriction_evidence,
        tj.fit_score, tj.recommendation,
        sp.storage_url AS sharepoint_resume_url,
        iv.scheduled_at AS interview_scheduled_at,
        iv.time_zone AS interview_time_zone,
        iv.interview_format,
        stages.interview_stages,
        COUNT(*) OVER()::int AS total_count
      FROM applications a
      JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON a.job_id = j.id
      LEFT JOIN target_jobs tj ON tj.job_id = j.id AND tj.candidate_id = a.candidate_id
      -- Matched to the exact resume version the "Studio" button opens - see
      -- api/candidates/[id]/applications/dashboard/route.ts for why this
      -- joins on tailored_resume_version_id rather than "any PDF ever
      -- archived for this application".
      LEFT JOIN LATERAL (
        SELECT e.storage_url
        FROM application_resume_exports e
        WHERE e.application_id = a.id
          AND e.resume_version_id = a.tailored_resume_version_id
          AND e.export_type = 'pdf' AND e.status = 'created' AND e.storage_url IS NOT NULL
        ORDER BY COALESCE(e.updated_at, e.created_at) DESC
        LIMIT 1
      ) sp ON true
      -- Most recently created, non-cancelled interview round for this
      -- application - the quick "mark Interview" flow (ScheduleInterviewModal)
      -- creates exactly one row per interview; the full /interviews/schedule
      -- page can add more, so "most recent" also reflects a later reschedule.
      LEFT JOIN LATERAL (
        -- interview_format and time_zone were added after interview_schedules already
        -- existed. Normal code deploys do not run SQL migrations, so read the
        -- optional fields from the row JSON: older schemas return null instead
        -- of failing the entire dashboard query with an undefined-column 500.
        SELECT s.scheduled_at, to_jsonb(s)->>'time_zone' AS time_zone, to_jsonb(s)->>'interview_format' AS interview_format
        FROM interview_schedules s
        WHERE s.application_id = a.id
          AND COALESCE(s.status, 'scheduled') <> 'cancelled'
        ORDER BY s.created_at DESC
        LIMIT 1
      ) iv ON true
      -- Every non-cancelled stage (round), for the Interview column's full
      -- per-stage view. notes/rescheduled_at are read defensively the same
      -- way - added after this table already existed.
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
          'round_number', s.round_number,
          'round_type', COALESCE(to_jsonb(s)->>'round_type', 'interview'),
          'scheduled_at', s.scheduled_at,
          'time_zone', to_jsonb(s)->>'time_zone',
          'interview_format', to_jsonb(s)->>'interview_format',
          'status', COALESCE(s.status, 'scheduled'),
          'notes', to_jsonb(s)->>'notes',
          'rescheduled_at', to_jsonb(s)->>'rescheduled_at'
        ) ORDER BY s.round_number) AS interview_stages
        FROM interview_schedules s
        WHERE s.application_id = a.id
      ) stages ON true
      ${whereClause}
      ORDER BY ${orderSql}
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params
    );

    const documents = rows.length ? await query<{ application_id: string }>(
      `SELECT DISTINCT application_id FROM interview_preparation_files
       WHERE application_id = ANY($1::uuid[]) AND removed_at IS NULL AND content_type NOT LIKE 'audio/%'`,
      [rows.map(row => row.application_id)],
    ).catch((cause: { code?: string }) => {
      if (cause.code === "42P01") return [];
      throw cause;
    }) : [];
    const prepared = new Set(documents.map(row => row.application_id));
    var total = rows.length > 0 ? Number(rows[0].total_count) : 0;
    var paged: DashboardRow[] = rows.map(function (r) {
      var copy: any = { ...r, status_group: DISPLAY_GROUPS[r.status] || r.status, has_preparation: prepared.has(r.application_id) };
      delete copy.total_count;
      return copy;
    });

    var selectedCandidateName: string | null = null;
    if (candidateId) {
      var cand = candidates.find(function (c) { return c.id === candidateId; });
      if (cand) selectedCandidateName = cand.name;
    }

    // Counts only, not the up-to-100 joined rows this used to return on
    // every dashboard load (see /inbox and /inbox/approvals for the actual
    // work queue - this dashboard just needs to know whether to show a
    // link and how many badges to put on it).
    var taskParams: unknown[] = [];
    var taskFilter = "";
    if (candidateId) {
      taskFilter = " AND ai.candidate_id = $1";
      taskParams.push(candidateId);
    }
    var emailTaskCountsRow = await queryOne<{ pending_approvals: number; needs_reply: number; interviews: number; untracked: number; total: number }>(
       `SELECT
          COUNT(*) FILTER (WHERE ai.type = 'status_change_approval'
                                AND ai.application_id IS NOT NULL
                                AND ai.proposed_status IS NOT NULL
                                AND approval_app.status IS DISTINCT FROM ai.proposed_status)::int AS pending_approvals,
          COUNT(*) FILTER (WHERE ai.type = 'needs_reply')::int AS needs_reply,
          COUNT(*) FILTER (WHERE ai.type = 'interview_followup')::int AS interviews,
          COUNT(*) FILTER (WHERE ai.type = 'untracked_application')::int AS untracked,
          COUNT(*)::int AS total
        FROM action_items ai
        LEFT JOIN applications approval_app ON approval_app.id = ai.application_id
        WHERE ai.status IN ('open', 'in_progress')${taskFilter}`,
      taskParams
    );
    var emailTaskCounts = {
      pendingApprovals: emailTaskCountsRow?.pending_approvals ?? 0,
      needsReply: emailTaskCountsRow?.needs_reply ?? 0,
      interviews: emailTaskCountsRow?.interviews ?? 0,
      untracked: emailTaskCountsRow?.untracked ?? 0,
      total: emailTaskCountsRow?.total ?? 0,
    };

    return NextResponse.json({
      applications: paged, total, page, pageSize,
      statusCounts, currentStatusCounts, sourceCounts, candidates,
      selectedCandidateName,
      emailTaskCounts,
    });
  } catch (error: any) {
    console.error("[Candidate Dashboard API] Error:", {
      message: error?.message ?? String(error),
      code: error?.code,
      stack: error?.stack,
    });
    return NextResponse.json({ error: "Failed to load dashboard" }, { status: 500 });
  }
}
