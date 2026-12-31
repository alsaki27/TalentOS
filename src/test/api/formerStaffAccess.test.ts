// A deactivated person's session and keys must stop working.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn(),
  execute: vi.fn(),
}));
vi.mock("@/server/db/neon", () => db);
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => ({ value: "session" }) }) }));
vi.mock("@/server/auth/jwt", () => ({
  verifyJWT: vi.fn().mockResolvedValue({ user_id: "former", email: "former@example.com", role: "admin" }),
}));

import { NextRequest } from "next/server";
import { GET as candidate } from "@/app/api/candidates/[id]/route";
import { GET as analytics } from "@/app/api/analytics/route";
import { authenticateExtension, EXTENSION_SCOPES } from "@/lib/extensionAuth";
import { requirePublicApiScope } from "@/lib/publicApiAuth";
import { authenticateMcp } from "@/lib/mcpAuth";
import { publicCandidate } from "@/lib/candidateSecrets";

const request = () => new NextRequest("https://talentos.test/api/x", { headers: { authorization: "Bearer mcp_live_x" } });

describe("former staff access", () => {
  beforeEach(() => {
    db.query.mockClear();
    db.queryOne.mockReset();
  });

  it("refuses a deactivated person's session before reading anything", async () => {
    db.queryOne.mockResolvedValue({ user_id: "former", role: "admin", is_active: false });
    expect((await candidate(request(), { params: { id: "c" } })).status).toBe(401);
    expect((await analytics()).status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.queryOne.mock.calls.every(([sql]) => String(sql).includes("FROM profiles"))).toBe(true);
  });

  it("looks up every kind of key together with its owner's active flag", async () => {
    db.queryOne.mockResolvedValue(null);
    await authenticateExtension(request(), EXTENSION_SCOPES.queueRead);
    await requirePublicApiScope(request(), "candidates:read");
    await authenticateMcp(request());
    for (const [sql] of db.queryOne.mock.calls) expect(sql).toContain("p.is_active");
    expect(db.queryOne).toHaveBeenCalledTimes(3);
    expect(db.queryOne.mock.calls[0][0]).toContain("label = 'Muse agent (approved résumé download)'");
  });

  it("keeps password hashes, portal links and SSN columns away from API keys", () => {
    expect(publicCandidate({ id: "c", password_hash: "h", portal_token: "t", ssn_encrypted: "s" })).toEqual({ id: "c" });
  });
});
