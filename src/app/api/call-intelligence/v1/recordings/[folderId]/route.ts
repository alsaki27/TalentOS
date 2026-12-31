import { isIngestAuthorized, reply } from "@/lib/calls/ingest";
import { listMeetingFiles, RecordingsError } from "@/server/services/callSharePoint";

export const dynamic = "force-dynamic";

/** Download links for one meeting's recording and transcript. */
export async function GET(request: Request, { params }: { params: { folderId: string } }) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  if (process.env.CALL_SHAREPOINT_PICKUP_ENABLED !== "true") return reply({ error: "Pickup is switched off." }, 403);
  if (!/^[A-Za-z0-9]{1,128}$/.test(params.folderId)) return reply({ error: "Not found." }, 404);
  try {
    const files = await listMeetingFiles(params.folderId);
    return files ? reply({ files }) : reply({ error: "Not found." }, 404);
  } catch (error) {
    const status = error instanceof RecordingsError ? error.status : 0;
    console.error(`[call-pickup] folder read failed: ${status || "unexpected error"}`);
    return reply({ error: "SharePoint could not be read.", sharepointStatus: status }, status === 404 ? 404 : 502);
  }
}
