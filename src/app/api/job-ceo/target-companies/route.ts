import { NextRequest, NextResponse } from "next/server";
import { query } from "@/server/db/neon";

export const dynamic = "force-dynamic";

// Employers that applications have been made to, so the job_pool inflow can
// read their own job boards first. Company names and counts only, never
// anything about a candidate. Same bearer secret as the other script routes.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const secret = process.env.JOB_CEO_INGEST_SECRET;
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rows = await query<{ company: string; applications: number }>(
      `SELECT j.company, COUNT(*)::int AS applications
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
        WHERE btrim(COALESCE(j.company, '')) <> ''
        GROUP BY j.company`,
    );
    return NextResponse.json({ companies: rows });
  } catch (err) {
    console.error("[Job CEO] target-companies: query failed:", err);
    return NextResponse.json({ error: "Could not load companies" }, { status: 500 });
  }
}
