// src/app/api/candidates/[id]/resume/route.ts
// POST -> upload a resume file, store in configured storage (R2 or SharePoint),
// insert into resumes table, and update candidates.resume_url + resume_filename.

import { NextRequest, NextResponse } from "next/server";
import { queryOne, execute } from "@/server/db/neon";
import { deleteResumeFile } from "@/lib/resumeStorage";
import { uploadResumeFile } from "@/lib/resumeStorage";
import { requireCurrentUser } from "@/lib/auth";
import { withoutPasswordHash } from "@/lib/candidateSecrets";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { response: denied } = await requireCurrentUser();
  if (denied) return denied;
  const formData = await req.formData();
  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "no file provided" }, { status: 400 });
  }

  const existing = await queryOne<{ resume_url: string | null }>(
    'SELECT resume_url FROM candidates WHERE id = $1',
    [params.id]
  );

  const ext = file.name.split(".").pop();
  const path = `candidates/${params.id}/${Date.now()}.${ext}`;
  const buffer = new Uint8Array(await file.arrayBuffer());

  let uploaded: { url: string };
  try {
    uploaded = await uploadResumeFile(path, buffer, file.type);
  } catch (err: any) {
    console.error("Resume upload failed:", err);
    return NextResponse.json({ error: err.message ?? "Upload failed", details: String(err) }, { status: 500 });
  }

  let data;
  try {
    data = await queryOne<Record<string, any>>(
      'UPDATE candidates SET resume_url = $1, resume_filename = $2, updated_at = NOW() WHERE id = $3 RETURNING *',
      [uploaded.url, file.name, params.id]
    );
  } catch (err: any) {
    // The upload already succeeded — roll back the file to avoid orphans
    await deleteResumeFile(uploaded.url).catch(() => {});
    console.error("Resume upload DB update failed, rolled back uploaded file:", err);
    return NextResponse.json({ error: err.message ?? "Failed to save resume reference" }, { status: 500 });
  }

  // ── INSERT INTO resumes TABLE so the frontend can find it ──
  // The frontend's primaryResume comes from candidate.resumes, NOT candidates.resume_url.
  try {
      await execute(
        `INSERT INTO resumes (candidate_id, label, kind, file_url, filename, is_original_upload)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [params.id, file.name, "resume", uploaded.url, file.name, true]
      );
    } catch (err: any) {
    console.error("Resume insert into resumes table failed:", err);
    // Non-critical: the file is still stored and candidate is updated.
    // We log the error but don't fail the request.
  }

  try {
    await deleteResumeFile(existing?.resume_url);
  } catch {
    // Old file delete failure is non-critical; upload already succeeded
  }

  return NextResponse.json(withoutPasswordHash(data));
}
