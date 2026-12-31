import { NextResponse } from "next/server";
import { staffAccountsEnabled } from "@/server/auth/staffAccounts";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ accounts: staffAccountsEnabled() });
}
