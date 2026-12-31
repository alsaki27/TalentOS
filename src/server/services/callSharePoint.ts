// Read-only view of the recordings in SharePoint, for the transcription PC to fetch.
// It can reach meeting folders directly under Calls/{year} and nothing else.
import { getGraphToken } from "@/lib/integrations/sharepoint";

const GRAPH = "https://graph.microsoft.com/v1.0";
const FILES = new Set(["audio.m4a", "audio.wav", "transcript.txt"]);
const MEETING_PARENT = /\/root:\/Calls\/\d{4}$/;

interface Item {
  id: string; name: string; size?: number; lastModifiedDateTime?: string; folder?: unknown; file?: unknown;
  parentReference?: { path?: string }; "@microsoft.graph.downloadUrl"?: string;
}

export class RecordingsError extends Error {
  constructor(readonly status: number) { super(`SharePoint answered ${status}.`); }
}

async function graph<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await getGraphToken()}` }, signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new RecordingsError(response.status);
  return response.json() as Promise<T>;
}

async function driveUrl() {
  const site = process.env.CALL_SHAREPOINT_SITE || "inuberry.sharepoint.com:/sites/Skarion";
  const { id } = await graph<{ id: string }>(`${GRAPH}/sites/${site}?$select=id`);
  return `${GRAPH}/sites/${id}/drive`;
}

async function children(first: string) {
  const out: Item[] = [];
  let url: string | undefined = first;
  // A bound, so that one request cannot run for ever.
  for (let page = 0; url && page < 20; page++) {
    const body: { value: Item[]; "@odata.nextLink"?: string } = await graph(url);
    out.push(...body.value);
    url = body["@odata.nextLink"]?.startsWith(`${GRAPH}/`) ? body["@odata.nextLink"] : undefined;
  }
  return out;
}

export async function listMeetingFolders(now = new Date()) {
  const drive = await driveUrl();
  const year = now.getUTCFullYear();
  const folders: { id: string; name: string }[] = [];
  for (const each of [year - 1, year]) {
    try {
      const items = await children(`${drive}/root:/Calls/${each}:/children?$select=id,name,folder&$top=200`);
      folders.push(...items.filter((i) => i.folder).map(({ id, name }) => ({ id, name })));
    } catch (error) {
      // A year without calls has no folder.
      if (!(error instanceof RecordingsError && error.status === 404)) throw error;
    }
  }
  return folders;
}

/** Null when the id is not a meeting folder under Calls/{year}. */
export async function listMeetingFiles(folderId: string) {
  const drive = await driveUrl();
  const folder = await graph<Item>(`${drive}/items/${encodeURIComponent(folderId)}?$select=id,folder,parentReference`);
  if (!folder.folder || !MEETING_PARENT.test(decodeURIComponent(folder.parentReference?.path ?? ""))) return null;
  const items = await children(`${drive}/items/${encodeURIComponent(folderId)}/children`);
  return items.filter((i) => i.file && FILES.has(i.name) && i["@microsoft.graph.downloadUrl"]).map((i) => ({
    name: i.name, size: i.size ?? 0, modified: i.lastModifiedDateTime ?? null, url: i["@microsoft.graph.downloadUrl"]!,
  }));
}
