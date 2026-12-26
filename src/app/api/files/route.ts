// GET ?key=application-proofs/<application>/<file> -> one proof file, for
// signed-in staff. The bucket itself has no public address.

import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isProofKey } from "@/lib/proofFiles";
import { downloadFile } from "@/server/storage/storageApi";

// The uploader chose the stored content type. Only these open in the browser;
// anything else (HTML, SVG) downloads, so it cannot run on this site.
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

export async function GET(req: NextRequest) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;

  const key = req.nextUrl.searchParams.get("key") ?? "";
  if (!isProofKey(key)) return NextResponse.json({ error: "File not found." }, { status: 404 });

  let blob: Blob;
  try {
    blob = await downloadFile(key);
  } catch (error) {
    console.error("Proof download failed:", error);
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }

  const inline = INLINE_TYPES.has(blob.type);
  return new NextResponse(blob, {
    headers: {
      "Content-Type": inline ? blob.type : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${key.split("/").pop()}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
