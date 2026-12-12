import { NextResponse } from "next/server";
import { expireEmployerAccountRecovery } from "@/server/services/accountRecoveryBroker";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.ACCOUNT_RECOVERY_ENABLED !== "true") {
    return NextResponse.json({ status: "disabled" });
  }
  try {
    const result = await expireEmployerAccountRecovery();
    return NextResponse.json({ status: "ok", expired: result.expired });
  } catch {
    console.error("[account-recovery] Scheduled expiry failed.");
    return NextResponse.json({ error: "Could not expire account recovery secrets." }, { status: 503 });
  }
}
