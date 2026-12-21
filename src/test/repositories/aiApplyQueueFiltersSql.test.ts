import { afterEach, expect, it, vi } from "vitest";
import { invalidAiApplyQueueFilters, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { aiApplyQueueFilterSql } from "@/server/repositories/aiApplyQueueFiltersSql";

afterEach(() => vi.unstubAllEnvs());

it.each(["preparing","recovering","waiting_facts","portal_review","human_challenge","review_ready","proof_pending"])(
  "restricts %s to the authorized handoff view and keeps it out of bulk reset", action=>{
    const query=new URLSearchParams({action});
    expect(invalidAiApplyQueueFilters(query)).toBe(false);
    const filters=parseAiApplyQueueFilters(query);
    expect(filters.action).toBe(action);
    for(const cutoff of [undefined,"settings.cutoff"])expect(aiApplyQueueFilterSql(filters,[],cutoff)).toBe(" AND (FALSE)");
    const params:unknown[]=[];
    expect(aiApplyQueueFilterSql(filters,params,undefined,true)).toContain(" = $1::text");
    expect(params).toEqual([action]);
    query.append("action","running");
    expect(invalidAiApplyQueueFilters(query)).toBe(true);
  }
);

it("uses a half-open local activity day for list and bulk selection", () => {
  const query = new URLSearchParams({ activityDate: "2026-03-08", activityZone: "America/New_York" });
  expect(invalidAiApplyQueueFilters(query)).toBe(false);
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(parseAiApplyQueueFilters(query), params);
  expect(params).toEqual(["2026-03-08", "America/New_York"]);
  expect(sql).toContain(">= ($1::date::timestamp AT TIME ZONE $2::text)");
  expect(sql).toContain("< (($1::date + 1)::timestamp AT TIME ZONE $2::text)");
  expect(sql).not.toContain("24 hours");
});

it("rejects malformed, repeated or conflicting calendar dates and invalid zones", () => {
  for (const query of ["activityDate=2026-02-29", "activityDate=2026-04-31", "activityDate=not-a-date",
    "activityDate=2026-01-01&activityDate=2026-01-02", "activityDate=2026-01-01&timeline=2d",
    "activityDate=2026-01-01&activityZone=Bad/Zone", "activityZone=UTC&activityZone=UTC"]) {
    expect(invalidAiApplyQueueFilters(new URLSearchParams(query))).toBe(true);
  }
  expect(invalidAiApplyQueueFilters(new URLSearchParams("activityDate=2028-02-29"))).toBe(false);
});

it("combines a ticket, worker, issue and run state without matching an older assignment", () => {
  const filters = parseAiApplyQueueFilters(new URLSearchParams({
    search: "A#42", worker: "Lab_1%", blocker: "resume", action: "running", timeline: "2d",
  }));
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(filters, params);
  expect(sql).toContain("a.app_number = $1");
  expect(sql).toContain("ai_issue.application_id IS NULL AND coalesce(nullif(ai_pc.label");
  expect(sql).toContain("coalesce(ai_issue.reason,");
  expect(sql).toContain("ai_state.status IN ('leased','submitting','checking_answers')");
  expect(params).toEqual([42, "%Lab!_1!%%", expect.stringContaining("pdf|resume"), 2]);
});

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
