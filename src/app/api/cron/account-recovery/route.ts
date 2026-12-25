import { NextResponse } from "next/server";
import { diagnoseAccountReadiness, diagnoseRecentRecoveries, expireEmployerAccountRecovery } from "@/server/services/accountRecoveryBroker";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    if (new URL(request.url).searchParams.get("diagnose") === "readiness") return NextResponse.json(await diagnoseAccountReadiness());
    // Manual check: what stopped recent sign-up emails. Details go to the server log only.
    if (new URL(request.url).searchParams.get("diagnose") === "recent") return NextResponse.json(await diagnoseRecentRecoveries());
    const result = await expireEmployerAccountRecovery();
    return NextResponse.json({ status: result.tablesReady ? "ok" : "waiting_for_migration", expired: result.expired });
  } catch {
    console.error("[account-recovery] Scheduled expiry failed.");
    return NextResponse.json({ error: "Could not expire account recovery secrets." }, { status: 503 });
  }
}
