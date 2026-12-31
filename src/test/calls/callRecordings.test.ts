import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/integrations/sharepoint", () => ({ getGraphToken: async () => "graph-token" }));
vi.mock("@/server/db/neon", () => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));

import { GET as folders } from "@/app/api/call-intelligence/v1/recordings/route";
import { GET as files } from "@/app/api/call-intelligence/v1/recordings/[folderId]/route";

const request = (token = "test-token") => new Request("https://talentos.test/x", { headers: { authorization: `Bearer ${token}` } });
const graph = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A drive with one meeting folder whose parent is `parent`. */
function drive(parent = "/drive/root:/Calls/2026") {
  graph.mockImplementation(async (url: string) => {
    if (url.includes("/sites/inuberry")) return json({ id: "site-1" });
    if (url.includes("/root:/Calls/2025:")) return json({}, 404);
    if (url.includes("/root:/Calls/2026:")) return json({ value: [{ id: "A1", name: "meeting", folder: {} }, { id: "F1", name: "note.txt" }] });
    if (url.endsWith("/items/A1/children")) {
      const file = (name: string) => ({ id: name, name, size: 3, file: {}, lastModifiedDateTime: "2026-01-02T10:00:00Z",
        "@microsoft.graph.downloadUrl": `https://x.sharepoint.com/${name}` });
      return json({ value: [file("audio.m4a"), file("transcript.txt"), file("salaries.xlsx")] });
    }
    return json({ id: "A1", folder: {}, parentReference: { path: parent } });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-31T12:00:00Z"), toFake: ["Date"] });
  vi.stubGlobal("fetch", graph);
  vi.stubEnv("CALL_INGEST_TOKEN", "test-token");
  vi.stubEnv("CALL_SHAREPOINT_PICKUP_ENABLED", "true");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("recordings for the transcription PC", () => {
  it("needs the key and the switch", async () => {
    expect((await folders(request("wrong"))).status).toBe(401);
    vi.stubEnv("CALL_SHAREPOINT_PICKUP_ENABLED", "");
    expect((await folders(request())).status).toBe(403);
    expect((await files(request(), { params: { folderId: "A1" } })).status).toBe(403);
    expect(graph).not.toHaveBeenCalled();
  });

  it("lists meeting folders, then only the recording and transcript", async () => {
    drive();
    expect(await (await folders(request())).json()).toEqual({ folders: [{ id: "A1", name: "meeting" }] });
    const body = await (await files(request(), { params: { folderId: "A1" } })).json();
    expect(body.files.map((f: { name: string }) => f.name)).toEqual(["audio.m4a", "transcript.txt"]);
  });

  it.each(["/drive/root:/HR", "/drive/root:", "/drive/root:/Calls", "/drive/root:/Calls/2026/meeting", "/drive/root:/Private/Calls/2026x"])(
    "refuses a folder under %s", async (parent) => {
      drive(parent);
      expect((await files(request(), { params: { folderId: "A1" } })).status).toBe(404);
      expect(graph.mock.calls.some(([url]) => String(url).endsWith("/children"))).toBe(false);
    });

  it("says when Microsoft refuses the site", async () => {
    graph.mockResolvedValue(json({}, 403));
    const response = await folders(request());
    expect(response.status).toBe(502);
    expect((await response.json()).sharepointStatus).toBe(403);
  });
});
