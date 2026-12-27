import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { startLoginAttempt } from "@/server/auth/loginThrottle";

const db = vi.hoisted(() => ({ queryOne: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => db);

// Stands in for the table: one counter per key.
const rows = new Map<string, number>();
beforeEach(() => {
  rows.clear();
  db.queryOne.mockReset().mockImplementation(async (_sql: string, [key]: [string]) => {
    rows.set(key, (rows.get(key) ?? 0) + 1);
    return { attempts: rows.get(key), retry_after: 600 };
  });
  db.execute.mockReset().mockImplementation(async (sql: string, [key]: [string]) => {
    if (sql.startsWith("DELETE")) rows.delete(key);
    else rows.set(key, Math.max((rows.get(key) ?? 0) - 1, 0));
  });
});

const from = (address: string) =>
  new NextRequest("https://talentos.test/api/auth/login", { headers: { "cf-connecting-ip": address } });
const attempt = (email: string, address = "203.0.113.5") => startLoginAttempt(from(address), "staff", email);

describe("sign-in attempt limit", () => {
  it("refuses the eleventh wrong password for one account from one address", async () => {
    for (let i = 0; i < 10; i++) expect((await attempt("a@example.com")).blocked).toBeNull();
    const refused = (await attempt("a@example.com")).blocked!;
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("600");
  });

  it("leaves colleagues on the same office address able to sign in", async () => {
    for (let i = 0; i < 30; i++) await attempt("a@example.com");
    expect((await attempt("b@example.com")).blocked).toBeNull();
  });

  it("does not build up from correct passwords", async () => {
    for (let i = 0; i < 300; i++) {
      const result = await attempt("a@example.com");
      expect(result.blocked).toBeNull();
      await result.succeeded();
    }
  });

  it("limits guessing one account from many addresses", async () => {
    for (let i = 0; i < 100; i++) await attempt("a@example.com", `198.51.100.${i}`);
    expect((await attempt("a@example.com", "192.0.2.1")).blocked?.status).toBe(429);
  });

  it("limits one address trying many accounts", async () => {
    for (let i = 0; i < 200; i++) await attempt(`user${i}@example.com`);
    expect((await attempt("another@example.com")).blocked?.status).toBe(429);
  });

  it("stores digests, never the email or address", async () => {
    await attempt("a@example.com");
    for (const key of rows.keys()) expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lets people sign in when the table is unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.queryOne.mockRejectedValue(new Error('relation "login_throttle" does not exist'));
    expect((await attempt("a@example.com")).blocked).toBeNull();
  });
});
