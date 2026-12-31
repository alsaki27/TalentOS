// src/app/api/candidates/[id]/route.ts
// GET    -> candidate profile + their applications (with job info joined)
// PATCH  -> update candidate fields (incl. resume_url after upload)
// DELETE -> remove a candidate (cascades to their applications + resume variants)

import { candidateHasPortalAccount } from "@/lib/candidateHasPortalAccount";
import { NextRequest, NextResponse } from "next/server";
import { DESTRUCTIVE_MANAGER_ROLES, isCandidateContractRoleKey, MASTER_DATA_MANAGER_ROLES, requireCurrentUser, getTeamRoleKey } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { deleteStorageFile } from "@/lib/storage";
import { deleteResumeFile } from "@/lib/resumeStorage";
import { deleteCandidateContract } from "@/server/storage/candidateContractStorage";
import { query, queryOne, execute } from "@/server/db/neon";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { isCandidatePipelineStage } from "@/lib/candidatePipeline";
import { candidateTimezoneForSave } from "@/server/services/locationTimezoneService";
import { isMissingPostgresColumn } from "@/server/db/schemaCompatibility";
import { CANDIDATE_CITIZENSHIP_FIELDS, parseCandidateCitizenship } from "@/lib/candidateCitizenship";
import { isMissingCitizenshipColumn } from "@/server/repositories/candidatesRepository";

export const dynamic = "force-dynamic";

const profileFields = [
  "name", "email", "phone", "target_roles", "preferred_locations", "salary_expectation", "work_authorization",
  "linkedin_url", "github_url", "portfolio_url", "visa_status", "target_industries", "current_location",
  "location_preference", "work_mode_preference", "available_start_date", "verified_skills",
  "eeo_gender", "eeo_race", "eeo_veteran", "eeo_disability",
];

const managerFields = [
  "status", "pipeline_stage", "target_tier", "notes", "resume_url", "resume_filename",
  "portal_token_expires_at", "portal_token_revoked_at", "home_address", "birth_date", "open_to_relocation",
  "driving_license", "driving_license_state", "driving_license_expiry", "pe_license_il", "education_gpa",
  "education_gpa_year", ...CANDIDATE_CITIZENSHIP_FIELDS,
];

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response: denied } = await requireCurrentUser();
  if (denied) return denied;
  try {
    const candidate = await queryOne<Record<string, any>>('SELECT * FROM candidates WHERE id = $1', [params.id]);
    if (!candidate) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // The contract migration may be pending on an older database. Existing
    // candidates are defined as contracted, so keep their profile consistent
    // with the candidates-list compatibility behavior until it is applied.
    if (typeof candidate.has_contract !== "boolean") candidate.has_contract = true;
    // Never send the candidate's password hash to the browser, even to staff.
    candidate.has_portal_account = candidateHasPortalAccount(candidate);
    delete candidate.password_hash;

    const rawApplications = await query<Record<string, any>>(`
      SELECT a.*,
        jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company, 'location', j.location, 'role_tier', j.role_tier, 'eligibility_restricted', j.eligibility_restricted, 'requires_citizenship', j.requires_citizenship, 'citizenship_countries', j.citizenship_countries, 'export_control_restricted', j.export_control_restricted, 'eligibility_restriction_evidence', j.eligibility_restriction_evidence) as jobs
      FROM applications a
      LEFT JOIN jobs j ON a.job_id = j.id
      WHERE a.candidate_id = $1
      ORDER BY COALESCE(a.applied_at, a.ae_applied_at) DESC NULLS LAST
    `, [params.id]);
    const applications = rawApplications.map((application) => application.ae_stage === "applied"
      ? {
          ...application,
          status: "applied",
          applied_at: application.applied_at ?? application.ae_applied_at,
        }
      : application);

    const resumes = await query<Record<string, any>>('SELECT * FROM resumes WHERE candidate_id = $1 ORDER BY created_at DESC', [params.id]);

    return NextResponse.json({ ...candidate, applications, resumes }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser();
  if (response) return response;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Expected candidate fields" }, { status: 400 });
  }
  if (!MASTER_DATA_MANAGER_ROLES.includes(context.profile.role) && managerFields.some((field) => field in body)) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  if (body.pipeline_stage !== undefined && !isCandidatePipelineStage(body.pipeline_stage)) {
    return NextResponse.json({ error: "Invalid candidate pipeline stage" }, { status: 400 });
  }
  if (body.has_contract !== undefined && typeof body.has_contract !== "boolean") {
    return NextResponse.json({ error: "has_contract must be true or false" }, { status: 400 });
  }
  const citizenship = parseCandidateCitizenship(body);
  if (!citizenship.ok) return NextResponse.json({ error: citizenship.error }, { status: 400 });
  if ("has_contract" in body && !isCandidateContractRoleKey(getTeamRoleKey(context.profile.role, context.profile.role_variant))) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const updates: Record<string, unknown> = {};
  for (const f of [...profileFields, ...managerFields, "has_contract"]) {
    if (f in body) updates[f] = body[f];
  }
  Object.assign(updates, citizenship.value);

  if ("current_location" in updates) {
    if (updates.current_location !== null && (typeof updates.current_location !== "string" || updates.current_location.length > 300)) {
      return NextResponse.json({ error: "Enter a valid current location." }, { status: 400 });
    }
    try {
      updates.timezone = await candidateTimezoneForSave(updates.current_location, body.timezone_choice);
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Timezone lookup failed." }, { status: 400 });
    }
  }

  try {
    const keys = Object.keys(updates);
    if (keys.length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }
    let setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
    if (updates.has_contract === false) {
      // Reopening a signed agreement requires a fresh acceptance, even for identical text.
      setClause += ", contract_terms_version = CASE WHEN has_contract THEN gen_random_uuid()::text ELSE contract_terms_version END";
    }
    const values = Object.values(updates) as (string | number | boolean | object | Date | null)[];
    values.push(params.id);
    const sql = `UPDATE candidates SET ${setClause}, updated_at = NOW() WHERE id = $${keys.length + 1} RETURNING *`;
    const data = await queryOne<Record<string, any>>(sql, values);
    if (!data) throw new Error("Update failed");
    delete data.password_hash;

    if (context && data) {
      backgroundDispatch(logActivity({
        userId: context.profile.user_id,
        actorName: context.profile.display_name || context.profile.email || undefined,
        type: "update",
        description: `Updated candidate ${data.name}`,
        entityType: "candidate",
        entityId: params.id,
        entityName: data.name,
        metadata: { fields: Object.keys(updates) },
      }));
      void triggerWebhooks("candidate.updated", {
        candidate_id: params.id,
        updates: Object.keys(updates),
        updated_by: context.profile.user_id,
      });
    }

    return NextResponse.json(data);
  } catch (error: any) {
    if (citizenship.value && isMissingCitizenshipColumn(error)) {
      return NextResponse.json({ error: "Citizenship settings require database migration 158." }, { status: 503 });
    }
    if ("has_contract" in body && isMissingPostgresColumn(error, "has_contract")) {
      return NextResponse.json({ error: "Apply candidate contract migration 117 before changing contract status." }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(DESTRUCTIVE_MANAGER_ROLES);
  if (response) return response;

  try {
    const candidate = await queryOne<{ resume_url: string | null; avatar_url: string | null; name: string | null }>(
      'SELECT resume_url, avatar_url, name FROM candidates WHERE id = $1',
      [params.id]
    );
    const resumes = await query<{ file_url: string | null }>('SELECT file_url FROM resumes WHERE candidate_id = $1', [params.id]);
    const contractFiles = await query<{ storage_key: string }>(
      'SELECT storage_key FROM candidate_contract_files WHERE candidate_id = $1',
      [params.id],
    ).catch(() => []);

    await execute('DELETE FROM candidates WHERE id = $1', [params.id]);

    await Promise.all([
      deleteResumeFile(candidate?.resume_url),
      deleteStorageFile(candidate?.avatar_url),
      ...(resumes ?? []).map((r: any) => deleteResumeFile(r.file_url)),
      ...contractFiles.map((file) => deleteCandidateContract(file.storage_key).catch((error) => {
        console.error("[Candidate contracts] File cleanup failed.", error instanceof Error ? error.message : "unknown error");
      })),
    ]);

    if (context) {
      await logActivity({
        userId: context.profile.user_id,
        actorName: context.profile.display_name || context.profile.email || undefined,
        type: "delete",
        description: `Deleted candidate ${candidate?.name || params.id}`,
        entityType: "candidate",
        entityId: params.id,
        entityName: candidate?.name || undefined,
      });
      void triggerWebhooks("candidate.deleted", {
        candidate_id: params.id,
        name: candidate?.name || null,
        deleted_by: context.profile.user_id,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
