import { NextRequest, NextResponse } from "next/server";
import { activeFields } from "@/server/services/activeFieldsService";

export const dynamic = "force-dynamic";

// Fields and places of the candidates being placed, as totals only. Same bearer
// secret as the other script routes.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const secret = process.env.JOB_CEO_INGEST_SECRET;
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await activeFields());
  } catch (err) {
    console.error("[Job CEO] active-fields: query failed:", err);
    return NextResponse.json({ error: "Could not load fields" }, { status: 500 });
  }
}
