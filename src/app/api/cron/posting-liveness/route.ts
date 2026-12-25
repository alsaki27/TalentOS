import { NextResponse } from "next/server";
import { runPostingLivenessSweep } from "@/server/services/aiApplyAgents/postingLiveness";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runPostingLivenessSweep());
  } catch {
    console.error("[posting-liveness] Scheduled posting check failed.");
    return NextResponse.json({ error: "Could not check postings." }, { status: 503 });
  }
}
