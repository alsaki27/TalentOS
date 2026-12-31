import { isIngestAuthorized, reply } from "@/lib/calls/ingest";
import { listMeetingFolders, RecordingsError } from "@/server/services/callSharePoint";

export const dynamic = "force-dynamic";

/** The meeting folders in SharePoint. Off unless CALL_SHAREPOINT_PICKUP_ENABLED=true. */
export async function GET(request: Request) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  if (process.env.CALL_SHAREPOINT_PICKUP_ENABLED !== "true") return reply({ error: "Pickup is switched off." }, 403);
  try {
    return reply({ folders: await listMeetingFolders() });
  } catch (error) {
    const status = error instanceof RecordingsError ? error.status : 0;
    console.error(`[call-pickup] listing failed: ${status || "unexpected error"}`);
    return reply({ error: "SharePoint could not be read.", sharepointStatus: status }, 502);
  }
}
