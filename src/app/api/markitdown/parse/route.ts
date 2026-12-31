import { NextRequest, NextResponse } from "next/server";
import { convertPdfToMarkdown, isMarkitdownAvailable } from "@/lib/markitdown";
import { requireCurrentUser } from "@/lib/auth";

export async function GET() {
  const { response: denied } = await requireCurrentUser();
  if (denied) return denied;
  return NextResponse.json({ available: isMarkitdownAvailable() });
}

export async function POST(req: NextRequest) {
  const { response: denied } = await requireCurrentUser();
  if (denied) return denied;
  const formData = await req.formData();
  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  const result = await convertPdfToMarkdown(buffer, file.name);

  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  return NextResponse.json({ markdown: result.markdown });
}
