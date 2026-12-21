import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Import the real adapter after selecting the runtime. No driver opens a socket.
const mock = vi.hoisted(() => ({
  events: [] as string[],
  failOnceAt: "",
  neonTransaction: vi.fn(),
}));
vi.mock("pg", () => {
  function record(event: string) {
    mock.events.push(event);
    if (event === mock.failOnceAt) {
      mock.failOnceAt = "";
      throw new Error("Connection terminated during " + event);
    }
  }
  class Client {
    async connect() { record("connect"); }
    async query(text: string) {
      record(text);
      return { rows: [{ ok: true }], rowCount: 1 };
    }
    async end() { record("end"); }
    release() { record("release"); }
  }
  class Pool {
    on() {}
    async end() { record("discard"); }
    async connect() {
      const client = new Client();
      await client.connect();
      return client;
    }
  }
  return { default: { Pool, Client } };
});
vi.mock("@neondatabase/serverless", () => ({
  neon: () => ({ query: (text: string) => ({ text }), transaction: mock.neonTransaction }),
}));

const observe = { onPgPhase: (phase: string) => { mock.events.push("phase:" + phase); } };
const connected = ["phase:connect", "connect", "phase:statements", "BEGIN"];
const committing = [...connected, "SELECT $1", "phase:commit", "COMMIT"];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://127.0.0.1/adapter-test");
  vi.stubGlobal("__TALENTOS_HYPERDRIVE_CONNECTION_STRING", undefined);
  vi.stubGlobal("navigator", { userAgent: "node" });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  mock.events.length = 0;
  mock.failOnceAt = "";
  mock.neonTransaction.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(["node", "Cloudflare-Workers"])("observed PostgreSQL transactions on %s", runtime => {
  const close = runtime === "node" ? "release" : "end";
  beforeEach(() => { vi.stubGlobal("navigator", { userAgent: runtime }); });

  it("announces each phase before I/O and preserves results", async () => {
    const db = (await import("@/server/db/neon")).sql();
    const result = await db.transaction([db.query("SELECT $1", [1])], observe);
    expect(mock.events).toEqual([...committing, close]);
    expect(result).toEqual([[{ ok: true }]]);
  });

  it.each([
    ["connect", ["phase:connect", "connect"]],
    ["BEGIN", [...connected, close]],
    ["SELECT $1", [...connected, "SELECT $1", "ROLLBACK", close]],
    ["COMMIT", [...committing, "ROLLBACK", close]],
  ] as const)("never replays an observed transaction after a connection failure at %s", async (failure, events) => {
    mock.failOnceAt = failure;
    const db = (await import("@/server/db/neon")).sql();
    await expect(db.transaction(tx => [tx.query("SELECT $1", [1])], observe))
      .rejects.toThrow("Connection terminated during " + failure);
    expect(mock.events).toEqual(events);
  });
});

it("retains the Node connection retry for callers without an observer", async () => {
  mock.failOnceAt = "connect";
  const db = (await import("@/server/db/neon")).sql();
  await db.transaction(tx => [tx.query("SELECT $1", [1])]);
  expect(mock.events).toEqual(["connect", "discard", "connect", "BEGIN", "SELECT $1", "COMMIT", "release"]);
});

it("leaves the transaction outcome unknown for Neon HTTP, including a failed request", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://fixture.neon.tech/adapter-test");
  const db = (await import("@/server/db/neon")).sql();
  mock.neonTransaction.mockResolvedValueOnce([[]]).mockRejectedValueOnce(new Error("HTTP timeout"));
  await expect(db.transaction(tx => [tx.query("SELECT 1")], observe)).resolves.toEqual([[]]);
  await expect(db.transaction(tx => [tx.query("SELECT 1")], observe)).rejects.toThrow("HTTP timeout");
  expect(mock.neonTransaction.mock.calls).toEqual([[[{ text: "SELECT 1" }]], [[{ text: "SELECT 1" }]]]);
  expect(mock.events).toEqual([]);
});
