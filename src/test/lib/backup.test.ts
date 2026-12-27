import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("@/server/db/neon", () => ({ query: (...args: unknown[]) => query(...args) }));

// Stands in for the four tables, honouring the keyset paging the backup uses.
function fakeTables(tables: Record<string, { id: string; note?: string }[]>) {
  query.mockImplementation(async (sql: string, params: string[]) => {
    const [, table] = sql.match(/FROM (\w+)/)!;
    const limit = Number(sql.match(/LIMIT (\d+)/)![1]);
    expect(sql).toContain("row_to_json(t)::text AS json");
    return (tables[table] ?? [])
      .filter((row) => !params.length || row.id > params[0])
      .slice(0, limit)
      .map((row) => ({ id: row.id, json: JSON.stringify(row) }));
  });
}

function fakeR2(failPart?: number) {
  const calls: { method: string; search: string; body?: ArrayBuffer | string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: ArrayBuffer | string }) => {
    const search = new URL(url).search;
    calls.push({ method: init.method, search, body: init.body });
    if (search === "?uploads=") return new Response("<r><UploadId>up/1=</UploadId></r>");
    if (init.method === "PUT") {
      const number = Number(new URL(url).searchParams.get("partNumber"));
      if (number === failPart) return new Response("no", { status: 500 });
      return new Response(null, { headers: { etag: `"e${number}"` } });
    }
    return new Response("<ok/>");
  });
  return calls;
}

const rows = (prefix: string, count: number, note = "") =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}${String(i).padStart(5, "0")}`, note }));

describe("stored backup", () => {
  beforeEach(() => {
    vi.resetModules();
    query.mockReset();
    for (const name of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) vi.stubEnv(name, "test");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uploads every row in equal-sized parts and stays readable by restore", async () => {
    // Multi-byte text, so part boundaries fall inside characters.
    const tables = { candidates: rows("c", 3), jobs: rows("j", 450, "é".repeat(20_000)), applications: rows("a", 200), resumes: [] };
    fakeTables(tables);
    const calls = fakeR2();
    const { storeBackupSnapshot, parseBackupSnapshot } = await import("@/lib/backup");
    const { UPLOAD_PART_BYTES } = await import("@/server/storage/storageApi");

    const result = await storeBackupSnapshot();

    const parts = calls.filter((c) => c.method === "PUT").map((c) => Buffer.from(c.body as ArrayBuffer));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts.slice(0, -1)) expect(part.length).toBe(UPLOAD_PART_BYTES);
    const snapshot = parseBackupSnapshot(JSON.parse(Buffer.concat(parts).toString("utf8")));
    expect(snapshot.tables).toEqual(tables);
    expect(snapshot.counts).toEqual({ candidates: 3, jobs: 450, applications: 200, resumes: 0 });
    expect(result.counts).toEqual(snapshot.counts);
    expect(calls.at(-1)).toMatchObject({ method: "POST", search: "?uploadId=up%2F1%3D" });
    expect(calls.at(-1)!.body).toContain('<PartNumber>1</PartNumber><ETag>"e1"</ETag>');
  });

  it("abandons the upload when a part fails", async () => {
    fakeTables({ candidates: rows("c", 1), jobs: [], applications: [], resumes: [] });
    const calls = fakeR2(1);
    const { storeBackupSnapshot } = await import("@/lib/backup");

    await expect(storeBackupSnapshot()).rejects.toThrow("R2 multipart upload failed (500)");
    expect(calls.at(-1)!.method).toBe("DELETE");
  });
});
