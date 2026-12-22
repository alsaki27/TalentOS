import { afterEach, expect, it, vi } from "vitest";
import { invalidAiApplyQueueFilters, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { aiApplyJobSourceSql, aiApplyQueueFilterSql } from "@/server/repositories/aiApplyQueueFiltersSql";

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

it("allows a bounded list of exact application tickets in the queue and reset scope", () => {
  const query = new URLSearchParams({ search: Array.from({ length: 76 }, (_, i) => `A#${41000 + i}`).join(", ") });
  expect(invalidAiApplyQueueFilters(query)).toBe(false);
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(parseAiApplyQueueFilters(query), params);
  expect(sql).toContain("a.app_number = ANY($1::int[])");
  expect(params).toEqual([Array.from({ length: 76 }, (_, i) => 41000 + i)]);
  query.set("search", query.get("search") + ", Muneeb");
  expect(invalidAiApplyQueueFilters(query)).toBe(true);
});

it("preserves exact list boundaries and rejects malformed or oversized mixed searches", () => {
  const params: unknown[] = [];
  const valid = new URLSearchParams({search:"a#41111; A # 41111\nA#41222"});
  expect(invalidAiApplyQueueFilters(valid)).toBe(false);
  expect(aiApplyQueueFilterSql(parseAiApplyQueueFilters(valid),params)).toContain("a.app_number = ANY");
  expect(params).toEqual([[41111,41222]]);
  for (const search of ["A#41011, missing", "A#41011, J#41012", "A#41011, A#0", "A#41011, ",
    Array.from({length:101},(_,i)=>`A#${i+1}`).join(" "),"A#41011, ".repeat(70)+"malformed"]) {
    const input = new URLSearchParams({search});
    expect(invalidAiApplyQueueFilters(input)).toBe(true);
    expect(parseAiApplyQueueFilters(input).search).toBe(search.trim());
  }
});

it("checks the active reason and excludes routing, checking and submission states before inspecting missing prompts", () => {
  const sql = aiApplyQueueFilterSql(parseAiApplyQueueFilters(new URLSearchParams({action:"needs_answers"})),[]);
  expect(sql).toContain("ai_issue.application_id IS NULL");
  expect(sql).toContain("ai_state.status='needs_human' AND ai_job.status='needs_human' AND ai_attempt.request_id IS NULL");
  expect(sql).toContain("ai_job.result->>'reason' IN ('missing_required_answers','missing_verified_contact')");
  expect(sql).toContain("jsonb_array_length(ai_job.result->'missingQuestions') > 0");
});

it("classifies an access-denied posting as a site access issue", () => {
  const params: unknown[] = [];
  const sql = aiApplyQueueFilterSql(parseAiApplyQueueFilters(new URLSearchParams({blocker:"access"})),params);
  expect(sql).toContain("coalesce(ai_issue.reason,");
  expect(params).toHaveLength(1);
  const pattern = new RegExp(String(params[0]));
  expect(pattern.test("posting_access_denied")).toBe(true);
  expect(pattern.test("posting_unavailable")).toBe(false);
});

it("keeps source domain boundaries and never treats a disabled destination lookup as a global match", () => {
  vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","false");
  expect(aiApplyJobSourceSql).toContain("(^|[.])(hiringcafe[.]com|hiring[.]cafe)$");
  for (const [source,host] of [["ashby","ashbyhq[.]com"],["lever","lever[.]co"],["greenhouse","greenhouse[.]io"]]) {
    const filter = parseAiApplyQueueFilters(new URLSearchParams({source,destinationPlatform:"__unknown__"}));
    const params: unknown[] = [];
    const sql = aiApplyQueueFilterSql(filter, params);
    expect(sql).toContain(`(^|[.])${host}$' THEN '${source}'`);
    expect(sql).toContain("AND (FALSE)");
    expect(params).toEqual([source]);
  }
});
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
