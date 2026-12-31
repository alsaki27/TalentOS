import { NextResponse } from "next/server";
import { runCallProcessing } from "@/server/services/callProcessing";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runCallProcessing(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[call-processing] Run failed:", (error as Error).name);
    return NextResponse.json({ error: "Call processing failed." }, { status: 503 });
  }
}
