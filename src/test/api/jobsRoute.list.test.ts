import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue({ total: 0 }),
}));

vi.mock("@/server/db/neon", () => mocks);
vi.mock("@/lib/auth", () => ({ requireCurrentUser: async () => ({ context: {}, response: null }) }));

import { GET } from "@/app/api/jobs/route";

function getJobs(params: Record<string, string>) {
  return GET(new NextRequest("https://talentos.test/api/jobs?" + new URLSearchParams(params)));
}

function listPredicates() {
  const [rowsSql] = mocks.query.mock.calls[0] as [string, unknown[]];
  const [countSql] = mocks.queryOne.mock.calls[0] as [string, unknown[]];
  const rowsStart = rowsSql.indexOf("WHERE COALESCE(j.source");
  const rowsEnd = rowsSql.indexOf("ORDER BY", rowsStart);
  return [
    rowsSql.slice(rowsStart, rowsEnd < 0 ? undefined : rowsEnd),
    countSql.slice(countSql.indexOf("WHERE COALESCE(j.source")),
  ];
}

describe("GET /api/jobs — exact lookup and Easy Apply visibility", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("returns the job number and searches exactly by J# in the rows and the count", async () => {
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    const job = { id: "fixture", job_number: 60102, easy_apply: { platform: "linkedin", mode: "native" } };
    mocks.query.mockResolvedValueOnce([job]);
    mocks.queryOne.mockResolvedValueOnce({ total: 1 });
    const response = await getJobs({ search: "J#60102", active: "active" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ jobs: [job], total: 1 });
    expect(mocks.query.mock.calls[0][0]).toContain("id, job_number");
    const [rowsSql] = mocks.query.mock.calls[0] as [string, unknown[]];
    const projection = rowsSql.slice(rowsSql.indexOf("SELECT jsonb_build_object('platform'"), rowsSql.indexOf(" AS easy_apply"));
    // The effective key prefers apply_url, so one key also matches older checks.
    expect(projection).toContain("eac.job_id = j.id AND eac.posting_key=job_easy_apply_posting_key(coalesce(nullif(btrim(j.apply_url), ''),");
    expect(projection.match(/job_easy_apply_posting_key\(/g)).toHaveLength(1);
    expect(projection).toContain("(j.is_active IS TRUE OR eac.mode <> 'native')");
    expect(projection).not.toMatch(/posted_at|original_age|interval|now\(\)/);
    const [rows, count] = listPredicates();
    for (const predicate of [rows, count]) {
      expect(predicate).toContain("j.job_number = $1::bigint");
      expect(predicate).not.toContain("j.title ILIKE $1");
      expect(predicate).toContain("j.is_active = ($4 = 'active')");
    }
    expect(mocks.query.mock.calls[0][1][0]).toBe(60102);
    expect(mocks.queryOne.mock.calls[0][1][0]).toBe(60102);
  });

  it("preserves text search and avoids querying Easy Apply storage when disabled", async () => {
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "false");
    const response = await getJobs({ search: "Electrical Designer", dateStart: "2026-11-22" });

    expect(response.status).toBe(200);
    expect(mocks.query.mock.calls[0][0]).toContain("NULL::jsonb AS easy_apply");
    for (const predicate of listPredicates()) {
      expect(predicate).toContain("j.title ILIKE $1 OR j.company ILIKE $1 OR j.location ILIKE $1");
      expect(predicate).not.toContain("job_easy_apply_checks");
    }
    expect(mocks.query.mock.calls[0][1][0]).toBe("%Electrical Designer%");
    expect(mocks.queryOne.mock.calls[0][1][0]).toBe("%Electrical Designer%");
  });

  it("preserves ordinary Posted date filters independently of Easy Apply evidence", async () => {
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    const response = await getJobs({ dateStart: "2026-11-22", dateEnd: "2026-12-06" });

    expect(response.status).toBe(200);
    for (const predicate of listPredicates()) {
      expect(predicate).toContain("j.posted_at >= NULLIF($8, '')::timestamp");
      expect(predicate).toContain("j.posted_at <= NULLIF($9, '')::timestamp");
      expect(predicate).not.toContain("job_easy_apply_checks");
    }
    expect(mocks.query.mock.calls[0][1].slice(7, 9)).toEqual(["2026-11-22", "2026-12-06"]);
    expect(mocks.queryOne.mock.calls[0][1].slice(7, 9)).toEqual(["2026-11-22", "2026-12-06"]);
  });

  it("applies platform filters without requiring migration 189 columns", async () => {
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "false");
    const response = await getJobs({ platform: "workday" });

    expect(response.status).toBe(200);
    const [rowsSql] = mocks.query.mock.calls[0] as [string, unknown[]];
    const [countSql] = mocks.queryOne.mock.calls[0] as [string, unknown[]];
    for (const sql of [rowsSql, countSql]) {
      expect(sql).toContain("to_jsonb(j)->>'listing_platform_id'");
      expect(sql).toContain("to_jsonb(j)->>'application_platform_id'");
      expect(sql).not.toMatch(/j\.(?:listing|application)_platform_id/);
    }
    expect(mocks.query.mock.calls[0][1]).toContain("workday");
    expect(mocks.queryOne.mock.calls[0][1]).toContain("workday");
  });

  it("uses indexed platform columns after canonical routes are enabled", async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "false");
    const response = await getJobs({ platform: "workday" });

    expect(response.status).toBe(200);
    const [rowsSql] = mocks.query.mock.calls[0] as [string, unknown[]];
    const [countSql] = mocks.queryOne.mock.calls[0] as [string, unknown[]];
    const predicates = [
      rowsSql.slice(rowsSql.indexOf("WHERE COALESCE(j.source"), rowsSql.indexOf("ORDER BY")),
      countSql.slice(countSql.indexOf("WHERE COALESCE(j.source")),
    ];
    for (const sql of predicates) {
      expect(sql).toContain("j.listing_platform_id");
      expect(sql).toContain("j.application_platform_id");
      expect(sql).not.toContain("to_jsonb(j)->>'listing_platform_id'");
    }
  });
});
