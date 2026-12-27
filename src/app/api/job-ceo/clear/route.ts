import { NextResponse } from "next/server";
import { execute } from "@/server/db/neon";
import { requireCurrentUser } from "@/lib/auth";

// This endpoint clears live Job CEO data and every imported job. It is an
// admin-only POST so that opening a link can never run it.
export const dynamic = "force-dynamic";

export async function POST() {
  const { response } = await requireCurrentUser(["admin"]);
  if (response) return response;

  try {
    await execute("DELETE FROM job_ceo_staging");
    await execute("DELETE FROM job_ceo_runs");
    await execute("DELETE FROM job_ceo_seen_signatures");
    await execute("DELETE FROM jobs WHERE source = 'openjobdata'");
    
    return NextResponse.json({ success: true, message: "All Job CEO run history has been cleared successfully!" });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
