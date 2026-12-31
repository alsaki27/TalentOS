import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
const storage = vi.hoisted(() => ({ putPrivateCallAudio: vi.fn(), getPrivateCallAudio: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/storage/storageApi", () => storage);

import { digest, isIngestAuthorized } from "@/lib/calls/ingest";
import { middleware } from "@/middleware";
import { POST as ingest } from "@/app/api/call-intelligence/v1/ingest/route";
import { PUT as putChunk } from "@/app/api/call-intelligence/v1/runs/[id]/hypotheses/[n]/route";
import { PUT as putAudio } from "@/app/api/call-intelligence/v1/runs/[id]/audio/route";
import { POST as finalize } from "@/app/api/call-intelligence/v1/runs/[id]/finalize/route";
import { readCallAudio } from "@/server/services/callAudio";

const id = "10000000-0000-4000-8000-000000000001";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const chunk = JSON.stringify({ segments: [{ segment_id: "s1", start_ms: 0, end_ms: 900, speaker: "Speaker 1", language: "en",
  hypotheses: [{ model_id: "multi_d", text: "Hello there.", status: "ok" }] }] });
const run = { id, processing_state: "receiving", processing_error: null, expected_chunks: 1, chunk_sha256: [sha(chunk)],
  received_chunks: [] as number[], audio_object_key: null as string | null, audio_sha256: null as string | null };

const request = (method: string, body?: string, headers: Record<string, string> = {}) =>
  new Request("https://talentos.test/x", { method, body, headers: { authorization: "Bearer test-token", ...headers } });

beforeEach(() => {
  vi.resetAllMocks();
  process.env.CALL_INGEST_TOKEN = "test-token";
});
afterEach(() => { delete process.env.CALL_INGEST_TOKEN; delete process.env.CALL_INGEST_TOKEN_SHA256; });

describe("worker API access", () => {
  it("refuses everything while the token is unset, and a wrong token", async () => {
    expect((await ingest(request("POST", "{}", { authorization: "Bearer nope" }))).status).toBe(401);
    delete process.env.CALL_INGEST_TOKEN;
    expect((await ingest(request("POST", "{}", { authorization: "Bearer " }))).status).toBe(401);
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it("lets only the exact worker paths past the session gate", async () => {
    const passes = async (method: string, path: string) =>
      (await middleware(new NextRequest(`https://talentos.test${path}`, { method }))).headers.get("x-middleware-next") === "1";
    const base = "/api/call-intelligence/v1";
    for (const [method, path] of [["POST", "/ingest"], ["GET", `/runs/${id}`], ["PUT", `/runs/${id}/audio`],
      ["PUT", `/runs/${id}/hypotheses/0`], ["POST", `/runs/${id}/finalize`]]) expect(await passes(method, base + path)).toBe(true);
    for (const [method, path] of [["GET", `${base}/ingest`], ["DELETE", `${base}/runs/${id}`], ["GET", `${base}/runs/${id}/audio`],
      ["POST", `${base}/other`], ["GET", "/api/calls"]]) expect(await passes(method, path)).toBe(false);
  });
});

describe("uploads", () => {
  it("reports the chunks still owed for a new call", async () => {
    db.queryOne.mockResolvedValueOnce(run);
    const response = await ingest(request("POST", JSON.stringify({ source_key: "made-up-1", title: "Practice call", started_at: null,
      duration_ms: 1000, attendees: [], sharepoint_url: null, expected_chunks: 1, chunk_sha256: [sha(chunk)] })));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ run_id: id, state: "receiving", duplicate: false, missing_chunks: [0] });
  });

  it("stores a chunk only when it matches the declared hash", async () => {
    db.queryOne.mockResolvedValueOnce(run);
    const bad = await putChunk(request("PUT", `${chunk} `, { "x-content-sha256": sha(`${chunk} `) }), { params: { id, n: "0" } });
    expect(bad.status).toBe(422);
    db.queryOne.mockResolvedValueOnce(run).mockResolvedValueOnce({ id });
    const good = await putChunk(request("PUT", chunk, { "x-content-sha256": sha(chunk) }), { params: { id, n: "0" } });
    expect(good.status).toBe(200);
  });

  it("does not write over a finalized call", async () => {
    db.queryOne.mockResolvedValue({ ...run, processing_state: "ready", audio_object_key: "calls/a", audio_sha256: sha("old") });
    expect((await putChunk(request("PUT", chunk, { "x-content-sha256": sha(chunk) }), { params: { id, n: "0" } })).status).toBe(200);
    const audio = await putAudio(request("PUT", "new", { "content-type": "audio/mp4", "x-content-sha256": sha("new") }), { params: { id } });
    expect(audio.status).toBe(409);
    expect((await finalize(request("POST"), { params: { id } })).status).toBe(202);
    expect(db.queryOne).toHaveBeenCalledTimes(3);
    expect(db.execute).not.toHaveBeenCalled();
    expect(storage.putPrivateCallAudio).not.toHaveBeenCalled();
  });

  it("stores audio under a private key", async () => {
    db.queryOne.mockResolvedValueOnce(run).mockResolvedValueOnce({ id });
    const response = await putAudio(request("PUT", "sound", { "content-type": "audio/wav", "x-content-sha256": sha("sound") }), { params: { id } });
    expect(response.status).toBe(200);
    expect(storage.putPrivateCallAudio).toHaveBeenCalledWith(`calls/${id}/${sha("sound")}.wav`, expect.any(ArrayBuffer), "audio/wav");
  });

  it("refuses to finalize with chunks missing", async () => {
    db.queryOne.mockResolvedValueOnce(run);
    const response = await finalize(request("POST"), { params: { id } });
    expect(response.status).toBe(422);
    expect((await response.json()).missing_chunks).toEqual([0]);
  });
});

describe("readCallAudio", () => {
  it("passes a byte range through and ignores anything else", async () => {
    storage.getPrivateCallAudio.mockResolvedValueOnce(new Response("ab", { status: 206,
      headers: { "content-type": "audio/mp4", "content-range": "bytes 0-1/10", "x-amz-request-id": "r" } }));
    const partial = await readCallAudio("calls/a", "bytes=0-1");
    expect(storage.getPrivateCallAudio).toHaveBeenLastCalledWith("calls/a", "bytes=0-1");
    expect(partial.status).toBe(206);
    expect(partial.headers["Content-Range"]).toBe("bytes 0-1/10");
    expect(Object.keys(partial.headers)).not.toContain("x-amz-request-id");
    storage.getPrivateCallAudio.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await readCallAudio("calls/a", "bytes=0-1,4-5")).status).toBe(404);
    expect(storage.getPrivateCallAudio).toHaveBeenLastCalledWith("calls/a", null);
  });
});

describe("upload key", () => {
  const allowed = (authorization?: string) =>
    isIngestAuthorized(new Request("http://test", { headers: authorization ? { authorization } : {} }));

  it("accepts the key when only its SHA-256 is stored", async () => {
    delete process.env.CALL_INGEST_TOKEN;
    const hash = await digest("made-up-key");
    process.env.CALL_INGEST_TOKEN_SHA256 = `${hash.toUpperCase()}\n`;
    expect(await allowed("Bearer made-up-key")).toBe(true);
    // Knowing the stored value does not open the door.
    for (const wrong of [undefined, "Bearer ", "Bearer other", `Bearer ${hash}`, "made-up-key"]) expect(await allowed(wrong)).toBe(false);
  });

  it("refuses everything when the stored value is not a SHA-256 and there is no key", async () => {
    delete process.env.CALL_INGEST_TOKEN;
    process.env.CALL_INGEST_TOKEN_SHA256 = "undefined";
    for (const any of ["Bearer undefined", "Bearer x", "Bearer "]) expect(await allowed(any)).toBe(false);
  });
});
