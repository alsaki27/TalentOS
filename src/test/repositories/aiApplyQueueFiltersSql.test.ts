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
