import { NextRequest, NextResponse } from "next/server";
import { requireAccount } from "@/server/auth/staffAccounts";
import { staffPhotoType } from "@/lib/staffPhoto";
import { queryOne } from "@/server/db/neon";
import { deleteFile, uploadFile } from "@/server/storage/storageApi";

const MAX_BYTES = 2 * 1024 * 1024;

async function replacePhoto(userId: string, key: string | null) {
  const before = await queryOne<{ avatar_key: string | null }>("SELECT avatar_key FROM profiles WHERE user_id = $1", [userId]);
  await queryOne("UPDATE profiles SET avatar_key = $2, updated_at = now() WHERE user_id = $1 RETURNING user_id", [userId, key]);
  if (before?.avatar_key) await deleteFile(before.avatar_key).catch(() => {});
}

export async function POST(req: NextRequest) {
  const { context, response } = await requireAccount();
  if (response) return response;
  const file = (await req.formData().catch(() => null))?.get("file");
  if (!(file instanceof File) || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Choose a JPG, PNG or WebP picture under 2 MB." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // The type comes from the file's own first bytes, not from what the browser claims.
  const type = staffPhotoType(bytes);
  if (!type) return NextResponse.json({ error: "Choose a JPG, PNG or WebP picture under 2 MB." }, { status: 400 });
  const key = `avatars/staff/${context!.profile.user_id}/${crypto.randomUUID()}.${type.extension}`;
  await uploadFile(key, bytes, type.mime);
  await replacePhoto(context!.profile.user_id, key);
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const { context, response } = await requireAccount();
  if (response) return response;
  await replacePhoto(context!.profile.user_id, null);
  return NextResponse.json({ ok: true });
}
