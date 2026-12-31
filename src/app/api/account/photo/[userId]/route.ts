import { NextRequest, NextResponse } from "next/server";
import { requireAccount } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";
import { downloadFile } from "@/server/storage/storageApi";

export async function GET(_req: NextRequest, { params }: { params: { userId: string } }) {
  const { response } = await requireAccount();
  if (response) return response;
  const row = await queryOne<{ avatar_key: string | null }>("SELECT avatar_key FROM profiles WHERE user_id::text = $1", [params.userId]);
  if (!row?.avatar_key) return NextResponse.json({ error: "No photo." }, { status: 404 });
  try {
    const blob = await downloadFile(row.avatar_key);
    return new NextResponse(blob, {
      headers: { "Content-Type": blob.type, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return NextResponse.json({ error: "No photo." }, { status: 404 });
  }
}
