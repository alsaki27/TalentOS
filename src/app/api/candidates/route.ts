// src/app/api/candidates/route.ts
// GET  -> paginated/filterable list of candidates
// POST -> create a new candidate

import { NextRequest, NextResponse } from "next/server";
import { ALL_USER_ROLES, MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { query, queryOne } from "@/server/db/neon";
import { isMissingPostgresColumn } from "@/server/db/schemaCompatibility";
import { isCandidatePipelineStage } from "@/lib/candidatePipeline";
import { candidateTimezoneForSave } from "@/server/services/locationTimezoneService";
import { countApplicationStatusRows, emptyStatusCounts, type ApplicationStatusCountRow } from "@/lib/applicationDisplayStatus";
import { candidateUpcoming } from "@/server/repositories/candidateActivityRepository";
import { CANDIDATE_CARD_UPCOMING_LIMIT } from "@/lib/candidateActivity";
import { optTrackingEnabled, parseCandidateCitizenship } from "@/lib/candidateCitizenship";
import { CANDIDATE_CITIZENSHIP_SQL_COLUMNS, CANDIDATE_IS_CITIZEN_SQL, isMissingCitizenshipColumn } from "@/server/repositories/candidatesRepository";
import { OPT_APPROVAL_VALUE_SQL, OPT_END_DATE_SQL, OPT_TRACKER_SQL_COLUMNS } from "@/server/repositories/candidateOptStatusRepository";
import { optTrackerFromRow, type OptTrackerSummary } from "@/lib/candidateOptStatus";
import { withoutPasswordHash } from "@/lib/candidateSecrets";

interface StudentAuditEnrichmentRow {
  candidate_id: string;
  rating: string;
  progress: number;
  mock_interviews: number;
}

interface OptApprovalEnrichmentRow extends Record<string, unknown> {
  id: string;
  candidate_id: string;
  approval_date: string | null;
}

interface CandidateApplicationStatusRow {
  candidate_id: string;
  application_id: string;
  status: ApplicationStatusCountRow["status"];
  source_type: ApplicationStatusCountRow["source_type"];
  application_stage: ApplicationStatusCountRow["application_stage"];
  has_active_interview: ApplicationStatusCountRow["has_active_interview"];
}

/**
 * Attaches audit_status/audit_progress/audit_mock_interviews to each candidate
 * row for the /candidates list columns, from the local student_audit_students
 * table (kept in sync by scripts/importStudentAudit.mjs). Best-effort: any
 * failure here (e.g. the tables don't exist yet) leaves candidates without
 * audit fields rather than failing the whole list request.
 */
async function enrichWithStudentAudit(rows: Record<string, any>[]): Promise<Record<string, any>[]> {
  if (rows.length === 0) return rows;
  try {
    const ids = rows.map((r) => r.id);
    const enrichment = await query<StudentAuditEnrichmentRow>(
      `SELECT l.candidate_id, s.rating, s.progress, s.mock_interviews
       FROM student_audit_links l
       JOIN student_audit_students s ON s.id = l.audit_student_id
       WHERE l.candidate_id = ANY($1)`,
      [ids]
    );
    if (enrichment.length === 0) return rows;

    const byCandidateId = new Map(enrichment.map((e) => [e.candidate_id, e]));
    return rows.map((row) => {
      const e = byCandidateId.get(row.id);
      if (!e) return row;
      return { ...row, audit_status: e.rating, audit_progress: e.progress, audit_mock_interviews: e.mock_interviews };
    });
  } catch (err) {
    console.error("[Candidates list] student-audit enrichment failed:", err);
    return rows;
  }
}

/** Adds the approval date only for the full candidates list that requests OPT days. */
async function enrichWithOptApproval(rows: Record<string, any>[]): Promise<Record<string, any>[]> {
  if (rows.length === 0) return rows;
  const trackedIds = rows.filter((row) => optTrackingEnabled(row.is_citizen)).map((row) => row.id);
  if (trackedIds.length === 0) return rows.map((row) => ({ ...row, opt_trackers: [] }));
  try {
    const approvals = await query<OptApprovalEnrichmentRow>(
      `SELECT o.id, o.candidate_id, ${OPT_APPROVAL_VALUE_SQL} AS approval_date, ${OPT_TRACKER_SQL_COLUMNS}
         FROM candidate_opt_status o JOIN candidates c ON c.id = o.candidate_id
        CROSS JOIN LATERAL (SELECT ${OPT_END_DATE_SQL} AS ends_on) deadline
        WHERE o.candidate_id = ANY($1::uuid[]) AND ${CANDIDATE_IS_CITIZEN_SQL} IS NOT TRUE
        ORDER BY CASE WHEN deadline.ends_on >= CURRENT_DATE THEN 0 WHEN deadline.ends_on IS NOT NULL THEN 1 ELSE 2 END,
          deadline.ends_on ASC NULLS LAST, o.created_at, o.id`,
      [trackedIds],
    );
    const byCandidateId = new Map<string, OptTrackerSummary[]>();
    for (const row of approvals) {
      const { country, length, unit } = optTrackerFromRow(row);
      const trackers = byCandidateId.get(row.candidate_id) ?? [];
      trackers.push({ id: row.id, country, length, unit, approvalDate: row.approval_date });
      byCandidateId.set(row.candidate_id, trackers);
    }
    return rows.map((row) => ({ ...row, opt_trackers: byCandidateId.get(row.id) ?? [] }));
  } catch (err) {
    console.error("[Candidates list] OPT approval enrichment failed:", err);
    return rows.map((row) => ({ ...row, opt_trackers: null }));
  }
}

/** Adds the same application-status buckets shown on each candidate's Applications tab. */
async function enrichWithApplicationStatusCounts(rows: Record<string, any>[]): Promise<Record<string, any>[]> {
  if (rows.length === 0) return rows;
  try {
    // Keep one row per application. Grouping only by candidate/status/stage and
    // BOOL_OR'ing interview state can incorrectly move every same-status
    // application into Interview when just one has an active interview.
    const applicationRows = await query<CandidateApplicationStatusRow>(
      `SELECT a.candidate_id,
              a.id AS application_id,
              a.status,
              a.application_stage, a.source_type,
              EXISTS (
                SELECT 1
                  FROM interview_schedules s
                 WHERE s.application_id = a.id
                   AND COALESCE(s.status, 'scheduled') IN ('planned', 'scheduled', 'in_progress')
              ) AS has_active_interview
         FROM applications a
        WHERE a.candidate_id = ANY($1::uuid[])`,
      [rows.map((row) => row.id)],
    );

    const applicationsByCandidate = new Map<string, ApplicationStatusCountRow[]>(rows.map((row) => [row.id, []]));
    for (const row of applicationRows) {
      applicationsByCandidate.get(row.candidate_id)?.push(row);
    }

    return rows.map((row) => ({
      ...row,
      application_status_counts: countApplicationStatusRows(applicationsByCandidate.get(row.id) ?? []),
    }));
  } catch (err) {
    console.error("[Candidates list] application status enrichment failed:", err);
    return rows.map((row) => ({ ...row, application_status_counts: null }));
  }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const compact = url.searchParams.get("compact") === "1";
  const includeOptDays = url.searchParams.get("includeOptDays") === "1";
  const includeApplicationCounts = url.searchParams.get("includeApplicationCounts") === "1";
  const includeUpcoming = !compact && url.searchParams.get("includeUpcoming") === "1";
  const includeManagers = !compact && url.searchParams.get("includeManagers") === "1";
  if (includeUpcoming || includeManagers) {
    const { response } = await requireCurrentUser(ALL_USER_ROLES);
    if (response) return response;
  }
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
  const search = (url.searchParams.get("search") || "").trim().replace(/[,()]/g, "");
  const status = url.searchParams.get("status") || "";
  const tier = url.searchParams.get("tier") || "";
  const pipelineStage = url.searchParams.get("pipelineStage") || "";
  const hasContractParam = url.searchParams.get("hasContract");
  const hasContract = hasContractParam === "yes" ? true : hasContractParam === "no" ? false : null;
  const showPlaced = url.searchParams.get("showPlaced") === "1";
  const showDropped = url.searchParams.get("showDropped") === "1";
  // Placed and dropped candidates are hidden by default - most work happens
  // on the still-active roster - unless a tick box opts one back in, or the
  // stage dropdown explicitly asks for exactly that one stage.
  const hiddenStages: string[] = [];
  if (!showPlaced) hiddenStages.push("placed");
  if (!showDropped) hiddenStages.push("dropped");

  const offset = (page - 1) * pageSize;
  const searchParam = `%${search}%`;
  // Actively-applying candidates surface first, then not-started, then placed, then dropped last.
  const stageOrder = `CASE c.pipeline_stage
      WHEN 'applying' THEN 0
      WHEN 'not_started' THEN 1
      WHEN 'paused' THEN 2
      WHEN 'placed' THEN 3
      WHEN 'dropped' THEN 4
      ELSE 5
    END`;

  async function loadPage(hasContractColumn: boolean) {
    const columns = compact
      ? "c.id, c.name, c.resume_url, c.resume_filename, EXISTS(SELECT 1 FROM base_resumes br WHERE br.candidate_id = c.id) as has_base_resume"
      : `c.id, c.name, c.email, c.phone, c.status, c.pipeline_stage, c.target_tier, c.resume_filename, c.avatar_url, c.created_at, ${hasContractColumn ? "c.has_contract" : "TRUE AS has_contract"}, ${CANDIDATE_CITIZENSHIP_SQL_COLUMNS}`;
    const contractFilter = hasContractColumn ? "AND ($6::boolean IS NULL OR c.has_contract = $6)" : "";
    const offsetParam = hasContractColumn ? 7 : 6;
    const limitParam = hasContractColumn ? 8 : 7;
    const hiddenStagesParam = hasContractColumn ? 9 : 8;
    const countHiddenStagesParam = hasContractColumn ? 7 : 6;
    const dataSql = `
      SELECT ${columns}${includeManagers ? `,
        (SELECT jsonb_object_agg(t.assignment_role, p.display_name)
           FROM candidate_application_team t JOIN profiles p ON p.user_id=t.user_id
          WHERE t.candidate_id=c.id AND t.assignment_role IN ('manager','secondary_manager')) AS managers` : ""}
      FROM candidates c
      WHERE ($1 = '' OR c.name ILIKE $2 OR c.email ILIKE $2)
        AND ($3 = '' OR c.status = $3)
        AND ($4 = '' OR c.target_tier = $4)
        AND ($5 = '' OR c.pipeline_stage = $5)
        ${contractFilter}
        AND ($5 <> '' OR c.pipeline_stage <> ALL($${hiddenStagesParam}::text[]))
      ORDER BY ${stageOrder}, c.name ASC
      OFFSET $${offsetParam} LIMIT $${limitParam}
    `;
    const countSql = `
      SELECT COUNT(*)::int as total FROM candidates c
      WHERE ($1 = '' OR c.name ILIKE $2 OR c.email ILIKE $2)
        AND ($3 = '' OR c.status = $3)
        AND ($4 = '' OR c.target_tier = $4)
        AND ($5 = '' OR c.pipeline_stage = $5)
        ${hasContractColumn ? "AND ($6::boolean IS NULL OR c.has_contract = $6)" : ""}
        AND ($5 <> '' OR c.pipeline_stage <> ALL($${countHiddenStagesParam}::text[]))
    `;
    const dataParams = hasContractColumn
      ? [search, searchParam, status, tier, pipelineStage, hasContract, offset, pageSize, hiddenStages]
      : [search, searchParam, status, tier, pipelineStage, offset, pageSize, hiddenStages];
    const countParams = hasContractColumn
      ? [search, searchParam, status, tier, pipelineStage, hasContract, hiddenStages]
      : [search, searchParam, status, tier, pipelineStage, hiddenStages];

    const [data, countRow] = await Promise.all([
      query<Record<string, any>>(dataSql, dataParams),
      queryOne<{ total: number }>(countSql, countParams),
    ]);
    return { data, countRow };
  }

  try {
    let result: Awaited<ReturnType<typeof loadPage>>;
    try {
      result = await loadPage(true);
    } catch (error) {
      if (!isMissingPostgresColumn(error, "has_contract")) throw error;
      // Migration 117 is additive and still pending. Older rows are defined to
      // have contracts, so keep the existing candidate list available while
      // the migration is scheduled. The `No contract` filter cannot match until
      // the new column exists.
      result = hasContract === false
        ? { data: [], countRow: { total: 0 } }
        : await loadPage(false);
    }

    const { data, countRow } = result;
    const auditItems = compact ? (data ?? []) : await enrichWithStudentAudit(data ?? []);
    const applicationItems = !compact && includeApplicationCounts
      ? await enrichWithApplicationStatusCounts(auditItems)
      : auditItems;
    let items = !compact && includeOptDays ? await enrichWithOptApproval(applicationItems) : applicationItems;
    if (includeUpcoming && items.length) {
      try {
        const upcoming = await candidateUpcoming(items.map((row) => row.id), CANDIDATE_CARD_UPCOMING_LIMIT);
        items = items.map((row) => ({ ...row, upcoming_activities: upcoming.get(row.id) ?? [] }));
      } catch {
        items = items.map((row) => ({ ...row, upcoming_activities: null }));
      }
    }
    return NextResponse.json({ items, total: countRow?.total ?? 0, page, pageSize });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;

  const body = await req.json();

  if (!body.name) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }

  if (typeof body.has_contract !== "boolean") {
    return NextResponse.json({ error: "Select whether this candidate has a signed Skarion agreement." }, { status: 400 });
  }
  const citizenship = parseCandidateCitizenship(body);
  if (!citizenship.ok) return NextResponse.json({ error: citizenship.error }, { status: 400 });

  if (!body.email || typeof body.email !== "string" || !body.email.trim()) {
    return NextResponse.json({ error: "email is required" }, { status: 400 });
  }

  if (!body.current_location || typeof body.current_location !== "string" || !body.current_location.trim()) {
    return NextResponse.json({ error: "current_location is required — it's used to detect the candidate's timezone" }, { status: 400 });
  }

  if (body.pipeline_stage !== undefined && !isCandidatePipelineStage(body.pipeline_stage)) {
    return NextResponse.json({ error: "Invalid candidate pipeline stage" }, { status: 400 });
  }

  if (body.current_location.length > 300) return NextResponse.json({ error: "Location is too long." }, { status: 400 });
  let timezone: string | null;
  try {
    timezone = await candidateTimezoneForSave(body.current_location, body.timezone_choice);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Timezone lookup failed." }, { status: 400 });
  }

  try {
    const fields = {
      name: body.name,
      email: body.email.trim(),
      phone: body.phone ?? null,
      status: body.status ?? "active",
      pipeline_stage: body.pipeline_stage ?? "not_started",
      target_tier: body.target_tier ?? null,
      notes: body.notes ?? null,
      linkedin_url: body.linkedin_url ?? null,
      github_url: body.github_url ?? null,
      portfolio_url: body.portfolio_url ?? null,
      visa_status: body.visa_status ?? null,
      target_industries: body.target_industries ?? null,
      location_preference: body.location_preference ?? null,
      work_mode_preference: body.work_mode_preference ?? null,
      available_start_date: body.available_start_date ?? null,
      target_roles: body.target_roles ?? null,
      current_location: body.current_location.trim(),
      timezone,
      ...(citizenship.value?.citizenship_country ? citizenship.value : {}),
    };
    function insertCandidate(includeContract: boolean) {
      const insertFields = includeContract ? { ...fields, has_contract: body.has_contract } : fields;
      const columns = Object.keys(insertFields);
      return queryOne<Record<string, any>>(
        `INSERT INTO candidates (${columns.join(", ")})
         VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING *`,
        Object.values(insertFields),
      );
    }
    let hasContractColumn = true;
    let data: Record<string, any> | null;
    try {
      data = await insertCandidate(true);
    } catch (error) {
      if (!isMissingPostgresColumn(error, "has_contract")) throw error;
      if (!body.has_contract) {
        return NextResponse.json({ error: "The candidate contract database update is required before creating a candidate marked No. No candidate was created." }, { status: 503 });
      }
      hasContractColumn = false;
      data = await insertCandidate(false);
    }
    if (!data) throw new Error("Insert failed");

    if (context && data) {
      await logActivity({
        userId: context.profile.user_id,
        actorName: context.profile.display_name || context.profile.email || undefined,
        type: "create",
        description: `Created candidate ${data.name}`,
        entityType: "candidate",
        entityId: data.id,
        entityName: data.name,
      });
      void triggerWebhooks("candidate.created", {
        candidate_id: data.id,
        name: data.name,
        email: data.email,
        created_by: context.profile.user_id,
      });
    }

    return NextResponse.json(withoutPasswordHash(hasContractColumn ? data : { ...data, has_contract: true }), { status: 201 });
  } catch (error: any) {
    if (isMissingCitizenshipColumn(error)) {
      return NextResponse.json({ error: "Citizenship settings require database migration 158." }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
