import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({ pool: null as any }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (text: string, params: unknown[] = []) => {
    const result = await dbState.pool.query(text, params);
    return result.rows[0] ?? null;
  },
}));

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;
const adminPool = enabled && hostAllowed ? new Pool({ connectionString }) : null;
let scopedPool: Pool | null = null;
let schema = "";
let approvedLoginEmail: typeof import("@/server/services/candidateAccountEmail").approvedLoginEmail;

describe("approved candidate account email (loopback PostgreSQL)", () => {
  it.skipIf(!enabled)("requires a disposable test database URL", () => expect(hostAllowed).toBe(true));

  beforeAll(async () => {
    if (!enabled || !hostAllowed) return;
    schema = `candidate_account_email_${randomUUID().replace(/-/g, "")}`;
    await adminPool!.query(`CREATE SCHEMA ${schema}`);
    const scopedUrl = new URL(connectionString!);
    scopedUrl.searchParams.set("options", `-c search_path=${schema},public`);
    scopedPool = new Pool({ connectionString: scopedUrl.toString() });
    dbState.pool = scopedPool;
    await scopedPool.query(`CREATE TABLE candidates(id uuid PRIMARY KEY,status text NOT NULL,email text,account_email text)`);
    ({ approvedLoginEmail } = await import("@/server/services/candidateAccountEmail"));
  });

  afterAll(async () => {
    await scopedPool?.end();
    if (schema && adminPool && hostAllowed) await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool?.end();
  });

  it.skipIf(!enabled || !hostAllowed)("uses account_email first, falls back to email, and omits inactive candidates", async () => {
    const accountEmailId = randomUUID();
    const fallbackId = randomUUID();
    const inactiveId = randomUUID();
    await scopedPool!.query(`INSERT INTO candidates(id,status,email,account_email) VALUES
      ($1,'active','legacy@example.test','  Login@Example.test  '),
      ($2,'active','Fallback@Example.test',NULL),
      ($3,'inactive','inactive@example.test','inactive-login@example.test')`, [accountEmailId, fallbackId, inactiveId]);

    expect(await approvedLoginEmail(accountEmailId)).toBe("Login@Example.test");
    expect(await approvedLoginEmail(fallbackId)).toBe("Fallback@Example.test");
    expect(await approvedLoginEmail(inactiveId)).toBeNull();
  });
});
