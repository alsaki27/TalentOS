import { afterEach, expect, it, vi } from "vitest";
import { parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { aiApplyQueueFilterSql } from "@/server/repositories/aiApplyQueueFiltersSql";

afterEach(() => vi.unstubAllEnvs());

it("constrains bulk reset selection by the selected canonical route facets", () => {
  vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
  const filters = parseAiApplyQueueFilters(new URLSearchParams({ routeStatus: "verified", destinationPlatform: "workday" }));
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(filters, params, "settings.cutoff");

  expect(sql).toContain("destinationStatus");
  expect(sql).toContain("destinationPlatform");
  expect(params).toEqual(["verified", "workday"]);
});

it("keeps platform predicates compatible with jobs rows before migration 189", () => {
  const unknownParams: unknown[] = [];
  const unknownSql = aiApplyQueueFilterSql(
    parseAiApplyQueueFilters(new URLSearchParams({ platform: "__unknown__" })), unknownParams,
  );
  expect(unknownSql).toContain("to_jsonb(j)->>'listing_platform_id'");
  expect(unknownSql).toContain("to_jsonb(j)->>'application_platform_id'");
  expect(unknownSql).not.toMatch(/j\.(?:listing|application)_platform_id/);
  expect(unknownParams).toEqual([]);

  const knownParams: unknown[] = [];
  const knownSql = aiApplyQueueFilterSql(
    parseAiApplyQueueFilters(new URLSearchParams({ platform: "workday" })), knownParams,
  );
  expect(knownSql).toContain("(to_jsonb(j)->>'listing_platform_id') = $1::text");
  expect(knownSql).toContain("(to_jsonb(j)->>'application_platform_id') = $1::text");
  expect(knownSql).not.toMatch(/j\.(?:listing|application)_platform_id/);
  expect(knownParams).toEqual(["workday"]);
});

it("uses the indexed platform columns after the route rollout enables the 189 schema", () => {
  vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(
    parseAiApplyQueueFilters(new URLSearchParams({ platform: "workday" })), params,
  );

  expect(sql).toContain("(j.listing_platform_id = $1::text OR j.application_platform_id = $1::text)");
  expect(sql).not.toContain("to_jsonb(j)->>'listing_platform_id'");
  expect(params).toEqual(["workday"]);
});
