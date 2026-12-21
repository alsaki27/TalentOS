import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireCurrentUser: async () => ({ context: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } }, response: null }),
}));
vi.mock("@/server/db/neon", () => mocks);

import { GET } from "@/app/api/admin/portal-coverage/route";

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

it("rejects ambiguous case links before querying coverage",async()=>{
  const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  for(const suffix of ["caseId=", "caseId=bad", "caseId="+id+"&caseId="+id,"caseId="+id+"&offset=100"]){
    expect((await GET(new Request("https://talentos.test/api/admin/portal-coverage?"+suffix))).status).toBe(400);
  }
  expect(mocks.queryOne).not.toHaveBeenCalled();
});

it("returns an explicit empty unavailable shape before portal coverage schema exists", async () => {
  mocks.queryOne.mockResolvedValueOnce({ ready: false });

  const response = await GET(new Request("https://talentos.test/api/admin/portal-coverage?offset=20"));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    available: false,
    unavailableReason: "portal_coverage_schema_not_ready",
    profiles: [],
    cases: [],
    captures: [],
    pagination: { offset: 20, limit: 100, nextOffset: null },
    workers: [],
  });
  expect(mocks.queryOne).toHaveBeenCalledTimes(1);
  expect(mocks.queryOne.mock.calls[0][0]).toContain("pg_catalog.pg_attribute");
  expect(mocks.query).not.toHaveBeenCalled();
});

it("keeps Portal Coverage readable with dispatch off once schema is ready", async () => {
  vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED", "false");
  mocks.queryOne.mockResolvedValueOnce({ ready: true });
  mocks.query.mockResolvedValue([]);

  const response = await GET(new Request("https://talentos.test/api/admin/portal-coverage"));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ available: true, playbooksEnabled: false, profiles: [], cases: [], captures: [], workers: [] });
  expect(mocks.query).toHaveBeenCalledTimes(4);
});
