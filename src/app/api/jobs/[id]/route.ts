// src/app/api/jobs/[id]/route.ts
// GET    -> single job, with applicants joined
// PATCH  -> update job fields (manual edits, or filling in ATS/LinkedIn details by hand)
// DELETE -> remove a job (cascades to its applications)

import { NextRequest, NextResponse } from "next/server";
import { DESTRUCTIVE_MANAGER_ROLES, JOB_EDITOR_ROLES, requireCurrentUser } from "@/lib/auth";
import { syncCompanyDirectoryFromJobs } from "@/lib/companyDirectory";
import { logActivity } from "@/lib/activity";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { query, queryOne, execute } from "@/server/db/neon";
import { findJobById } from "@/server/repositories/jobsRepository";
import { easyApplyProjectionSql } from "@/server/repositories/jobEasyApplyRepository";
import { detectJobEligibilityRestrictions } from "@/lib/jobEligibilityRestrictions";
import { jobApplicationRouteProjectionSql, jobApplicationRoutesEnabled } from "@/server/services/jobApplicationRouteProjection";

import { resolveJobCaptureTarget } from "@/server/services/jobCaptureStatusService";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response: denied } = await requireCurrentUser();
  if (denied) return denied;
  try {
    const jobSql = `
      SELECT j.*, ${easyApplyProjectionSql()} AS easy_apply,
        ${jobApplicationRouteProjectionSql()} AS application_route,
        COALESCE(
          (SELECT jsonb_agg(
            jsonb_build_object(
              'id', a.id,
              'status', a.status,
              'tailored_resume_version_id', a.tailored_resume_version_id,
              'candidates', jsonb_build_object('id', c.id, 'name', c.name)
            )
          ) FROM applications a LEFT JOIN candidates c ON a.candidate_id = c.id WHERE a.job_id = j.id),
          '[]'::jsonb
        ) as applications
      FROM jobs j
      WHERE j.id = $1 AND COALESCE(j.source, '') <> 'custom_interview'
    `;
    const job = await queryOne<Record<string, any>>(jobSql, [params.id]);
    if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const { jobStatus } = await resolveJobCaptureTarget(params.id);
    return NextResponse.json({
      ...job,
      application_routes_enabled: jobApplicationRoutesEnabled(),
      jobStatus,
      applicants: (job.applications ?? []).map((a: any) => ({
        application_id: a.id,
        candidate_id: a.candidates?.id,
        name: a.candidates?.name,
        status: a.status,
        tailored_resume_version_id: a.tailored_resume_version_id ?? null,
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(JOB_EDITOR_ROLES);
  if (response) return response;

  const body = await req.json();

  const allowedFields = [
    "title", "company", "location", "role_tier", "salary_range", "source_url", "notes",
    "is_active", "seniority_level", "employment_type", "applicants_count",
    "company_employees_count", "company_website", "posted_at",
    "external_job_id", "tracking_id", "ref_id", "apply_url", "description_html",
    "description_text", "benefits", "job_function", "industries", "input_url",
    "company_linkedin_url", "company_logo_url", "company_address", "company_slogan",
    "company_description", "job_poster_name", "job_poster_title",
    "job_poster_profile_url", "job_poster_photo_url", "raw_source_payload",
    "job_category", "category_tags", "category_relevance_score",
  ];
  const updates: Record<string, unknown> = {};
  for (const f of allowedFields) {
    if (f in body) updates[f] = body[f];
  }

  // System-derived columns are never admin-editable directly (not in
  // allowedFields above) - they're recomputed here whenever description_text
  // is part of this edit, so a manual edit stays in sync the same way every
  // other job-writing path does (jobsRepository.ts's createJob/createJobs/
  // updateJob/recordEnrichmentAttempt). Zero AI cost, pure regex.
  if ("description_text" in updates) {
    const detection = detectJobEligibilityRestrictions(updates.description_text as string | null | undefined);
    updates.eligibility_restricted = detection.eligibilityRestricted;
    updates.requires_citizenship = detection.requiresCitizenship;
    updates.citizenship_countries = detection.citizenshipCountries;
    updates.export_control_restricted = detection.exportControlRestricted;
    updates.eligibility_restriction_evidence = detection.evidence;
    updates.eligibility_detected_at = new Date().toISOString();
  }

  if ("job_category" in body) {
    updates.category_status = "done";
  } else if (["title", "description_text", "notes", "job_function", "industries", "company_description"].some((f) => f in body)) {
    // Core text changed without an explicit category override — the existing category
    // may no longer be accurate, so re-queue for the AI pass instead of leaving a stale one.
    updates.category_status = "pending";
    updates.job_category = null;
    updates.ai_suggested_category = null;
  }

  try {
    const keys = Object.keys(updates);
    if (keys.length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }
    const setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
    const values = Object.values(updates) as (string | number | boolean | object | Date | null)[];
    values.push(params.id);
    const sql = `UPDATE jobs SET ${setClause} WHERE id = $${keys.length + 1} RETURNING *`;
    const data = await queryOne<Record<string, any>>(sql, values);
    if (!data) throw new Error("Update failed");
    await syncCompanyDirectoryFromJobs([data]);

    if (context && data) {
      await logActivity({
        userId: context.profile.user_id,
        actorName: context.profile.display_name || context.profile.email || undefined,
        type: "update",
        description: `Updated job ${data.title}`,
        entityType: "job",
        entityId: params.id,
        entityName: data.title,
        metadata: { fields: Object.keys(updates) },
      });
      void triggerWebhooks("job.updated", {
        job_id: params.id,
        updates: Object.keys(updates),
        updated_by: context.profile.user_id,
      });
    }

    return NextResponse.json(data);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(DESTRUCTIVE_MANAGER_ROLES);
  if (response) return response;

  try {
    const job = await findJobById(params.id);
    await execute('DELETE FROM jobs WHERE id = $1', [params.id]);

    if (context) {
      await logActivity({
        userId: context.profile.user_id,
        actorName: context.profile.display_name || context.profile.email || undefined,
        type: "delete",
        description: `Deleted job ${job?.title || params.id}`,
        entityType: "job",
        entityId: params.id,
        entityName: job?.title || undefined,
      });
      void triggerWebhooks("job.deleted", {
        job_id: params.id,
        title: job?.title || null,
        deleted_by: context.profile.user_id,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
