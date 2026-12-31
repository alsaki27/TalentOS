// src/app/api/candidates/[id]/photo/route.ts
// POST -> upload a profile picture, store in the existing 'resumes' Supabase Storage
// bucket under an avatars/ prefix, and update candidates.avatar_url.

import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/server/db/neon";
import { deleteStorageFile } from "@/server/storage/storageApi";
import { uploadFile, getPublicUrl } from "@/server/storage/storageApi";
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

  let existing;
  existing = await queryOne<{ avatar_url: string | null }>(
    'SELECT avatar_url FROM candidates WHERE id = $1',
    [params.id]
  );

  const ext = file.name.split(".").pop();
  const path = `avatars/${params.id}/${Date.now()}.${ext}`;
  const buffer = new Uint8Array(await file.arrayBuffer());

  let publicUrl: string;
  try {
    const result = await uploadFile(path, buffer, file.type || "application/octet-stream");
    publicUrl = result.url;
  } catch (err: any) {
    console.error("Photo upload failed:", err);
    return NextResponse.json({ error: err.message ?? "Upload failed" }, { status: 500 });
  }

  let data;
  try {
    data = await queryOne<Record<string, any>>(
      'UPDATE candidates SET avatar_url = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [publicUrl, params.id]
    );
  } catch (err: any) {
    // Same rollback rationale as src/app/api/candidates/[id]/resume/route.ts -
    // don't leave an uploaded file the DB has no record of.
    await deleteStorageFile(publicUrl).catch(() => {});
    console.error("Photo upload DB update failed, rolled back uploaded file:", err);
    return NextResponse.json({ error: err.message ?? "Failed to save photo reference" }, { status: 500 });
  }

  await deleteStorageFile(existing?.avatar_url).catch(() => {});

  return NextResponse.json(withoutPasswordHash(data));
}