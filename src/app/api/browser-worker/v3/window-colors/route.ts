import { NextResponse } from "next/server";
import { readLabColors } from "@/server/services/labControls";
import { queueResponse } from "../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function POST(request: Request) {
  return queueResponse(async () => NextResponse.json(await readLabColors(request)));
}
