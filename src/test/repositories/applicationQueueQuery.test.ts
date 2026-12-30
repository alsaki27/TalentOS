import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/neon", () => ({
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue({ total: 0 }),
  execute: vi.fn(),
}));

import { query, queryOne } from "@/server/db/neon";
import { listApplicationQueue } from "@/server/repositories/applicationsRepository";
import { nativeEasyApplySql } from "@/server/repositories/jobEasyApplyRepository";
import { aiApplyApplied, aiApplyLatestActivityAt, aiApplyStateJoins } from "@/server/repositories/aiApplyQueueProjection";
import { parseQueueSort } from "@/lib/applicationQueueFilters";
import { parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";

const pending = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({getAiTicketQuestionsForApplications:pending}));

describe("application queue query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (query as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue([]);
  });

  it("applies current assigned answer checks before paging and counting, with a bounded batch size", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    const rows = Array.from({length:151},(_,i)=>({id:"ticket-"+i,requestId:"run-"+i,candidateId:"person-"+i}));
    try {
      vi.mocked(query).mockResolvedValueOnce(rows);
      pending.mockResolvedValueOnce(new Map([
        ["ticket-0",{runId:"run-0",candidateId:"person-0",questions:[]}],
        ["ticket-1",{runId:"stale",candidateId:"person-1",questions:["Old"]}],
        ["ticket-2",{runId:"run-2",candidateId:"other",questions:["Other"]}],
        ["ticket-3",{runId:"run-3",candidateId:"person-3",questions:["Open"]}],
      ])).mockResolvedValueOnce(new Map([["ticket-150",{runId:"run-150",candidateId:"person-150",questions:["Open"]}]]));
      vi.mocked(queryOne).mockResolvedValueOnce({ai_apply_attention:2});
      const result = await listApplicationQueue({view:"ai_apply_attention",page:2,pageSize:1,userRole:"application_engineer",userId:"ae",
        aiApplyFilters:parseAiApplyQueueFilters(new URLSearchParams({action:"needs_answers"}))});
      expect(result.total).toBe(2);
      expect(pending).toHaveBeenCalledTimes(2);
      expect(pending.mock.calls[0][0]).toHaveLength(150);
      expect(pending.mock.calls[1]).toEqual([["ticket-150"],"ae",{questionsOnly:true}]);
      const [[initial],[data,values]] = vi.mocked(query).mock.calls;
      const [counts,params] = vi.mocked(queryOne).mock.calls[0];
      expect(initial).toContain("a.assigned_to_user_id::text=settings.viewer");
      expect(initial).not.toContain("OFFSET");
      for (const sql of [data,counts]) expect(sql).toContain("ai_job.id=ANY(");
      expect(params?.at(-1)).toEqual(["run-3","run-150"]);
      expect(values).toEqual([...(params ?? []),1,1]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("never converts whole worker job rows while scanning the queue", () => {
    expect(aiApplyStateJoins(true, true)).not.toMatch(/to_jsonb\(q\)/);
  });

  it("counts only the open view and the badges the response reports", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    try {
      vi.mocked(queryOne).mockResolvedValueOnce({ai_apply_history:4,all:9,mine:1,ae_review:2,with_muse:3,with_ae:4,workflow:5,failed:6});
      const result = await listApplicationQueue({view:"ai_apply_history",includeItems:false});
      const counted = [...String(vi.mocked(queryOne).mock.calls[0][0]).matchAll(/::int AS "(\w+)"/g)].map(match => match[1]);
      expect(counted).toEqual(["ai_apply_history","all","mine","ae_review","with_muse","with_ae","workflow","failed",
        "ai_apply_open","ai_apply","ai_apply_attention","ai_apply_applied"]);
      expect(result.total).toBe(4);
      expect(result.stats).toEqual({all:9,mine:1,pendingAeReview:2,withMuse:3,withAes:4,aiPipeline:5,failed:6});
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps applied tickets out of the open AI view and reports every tab total", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    try {
      vi.mocked(queryOne).mockResolvedValueOnce({ai_apply_open:253,ai_apply:7,ai_apply_attention:40,ai_apply_applied:911});
      const result = await listApplicationQueue({view:"ai_apply_open"});
      expect(result.total).toBe(253);
      expect(result.aiApplyCounts).toEqual({open:253,inProgress:7,needsAttention:40,applied:911});
      expect(String(vi.mocked(query).mock.calls[0][0])).toContain(`AND NOT ${aiApplyApplied}`);
      await listApplicationQueue({view:"ai_apply_applied"});
      expect(String(vi.mocked(query).mock.calls[1][0])).toContain(`IS NOT NULL AND ${aiApplyApplied}`);
      expect((await listApplicationQueue({view:"all"})).aiApplyCounts).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });

  it("binds portal and application route exactly once on the AI queue", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","true");
    try {
      const facets = {platform:"linkedin",routeStatus:"verified",destinationPlatform:"workday"};
      await listApplicationQueue({view:"ai_apply_history",...facets,
        aiApplyFilters:parseAiApplyQueueFilters(new URLSearchParams(facets))});
      const params = vi.mocked(queryOne).mock.calls[0][1]!;
      for (const value of Object.values(facets)) expect(params.filter(param => param===value)).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });

  it("orders each AI queue by newest activity before pagination, breaking ties with the newest ticket", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    try {
      for (const view of ["ai_apply_history", "ai_apply", "ai_apply_attention"] as const) {
        await listApplicationQueue({ view, page: 2, pageSize: 10 });
        const sql = vi.mocked(query).mock.calls.at(-1)![0];
        const order = `ORDER BY (${aiApplyLatestActivityAt}) DESC NULLS LAST, a.app_number DESC NULLS LAST, a.id ASC`;
        expect(sql).toContain(order);
        expect(sql.indexOf(order)).toBeLessThan(sql.lastIndexOf("OFFSET"));
      }
    } finally { vi.unstubAllEnvs(); }
  });

  it("separates AI work before counting and paginating, and does not require the new schema while disabled", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    try {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
      await listApplicationQueue({page:1});
      expect(vi.mocked(query).mock.calls[0][0]).not.toContain("browser_worker_queue_handoffs");
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
      await listApplicationQueue({page:2,pageSize:10});
      for (const sql of [vi.mocked(query).mock.calls[1][0],vi.mocked(queryOne).mock.calls[1][0]]) {
        expect(sql).toContain("queue_lane='ai_apply'");
        expect(sql).toContain("AND NOT ((ai_state.status IN ('scheduled','queued','leased','prepared','submitting','checking_answers')");
      }
      const ordinary=vi.mocked(query).mock.calls[1][0];
      expect(ordinary.indexOf("AND NOT ((ai_state.status")).toBeLessThan(ordinary.indexOf("OFFSET"));
      await listApplicationQueue({view:"ai_apply"});
      expect(vi.mocked(query).mock.calls[2][0]).toContain("AND ai_state.status IS NOT NULL");
      expect(vi.mocked(query).mock.calls[2][0]).not.toContain("AND NOT ((ai_state.status");
      expect(vi.mocked(query).mock.calls[2][1]?.[0]).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps platform filters schema-safe with route rollout off and indexed after schema rollout", async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
    await listApplicationQueue({ page: 1, pageSize: 25, platform: "workday" });
    for (const [sql] of [vi.mocked(query).mock.calls[0], vi.mocked(queryOne).mock.calls[0]]) {
      expect(sql).toContain("(to_jsonb(j)->>'listing_platform_id')");
      expect(sql).toContain("(to_jsonb(j)->>'application_platform_id')");
      expect(sql).not.toMatch(/j\.(?:listing|application)_platform_id/);
    }

    vi.clearAllMocks();
    (query as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue([]);
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
    await listApplicationQueue({ page: 1, pageSize: 25, platform: "workday" });
    for (const [sql] of [vi.mocked(query).mock.calls[0], vi.mocked(queryOne).mock.calls[0]]) {
      expect(sql).toMatch(/j\.listing_platform_id/);
      expect(sql).toMatch(/j\.application_platform_id/);
    }
  });

  it("paginates all activity including blocked handoffs before assignment", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    // The test runtime provides SQLite. The application still targets Node 20 types.
    const { DatabaseSync }: { DatabaseSync: new (filename: string) => {
      prepare(sql: string): { all(): Record<string, unknown>[] };
      close(): void;
    } } = createRequire(import.meta.url)("node:sqlite");
    const db = new DatabaseSync(":memory:");
    try {
      await listApplicationQueue({ view: "ai_apply_history", search: "engineer", page: 2, pageSize: 10 });
      const [rowsSql, rowsParams] = vi.mocked(query).mock.calls[0];
      const [countsSql, countsParams] = vi.mocked(queryOne).mock.calls[0];
      const predicate = countsSql.match(/COUNT\(\*\) FILTER \(WHERE ([^\n]+)\)::int AS "ai_apply_history"/)?.[1];
      expect(predicate).toBeTruthy();
      expect(rowsSql.slice(0, rowsSql.lastIndexOf("ORDER BY"))).toContain(`AND (${predicate})`);
      expect(rowsParams?.slice(0, -2)).toEqual(countsParams);
      expect(countsParams).toContain("%engineer%");
      expect(rowsParams?.slice(-2)).toEqual([10, 10]);

      // Exercise the same predicate used for both rows and totals. A new handoff can
      // hide the previous worker, and an assigned worker can have no display label.
      const visible = db.prepare(`WITH activity(ticket, status, worker_id, label, reason) AS (
        VALUES ('never assigned', 'routing_blocked', NULL, NULL, 'unsupported_platform'),
               ('waiting', 'routing_blocked', NULL, NULL, 'review_handoff_pending'),
               ('no activity', NULL, NULL, NULL, NULL),
               ('new handoff', 'routing_blocked', 'older-pc', 'Lab', 'unsupported_platform'),
               ('id fallback', 'needs_human', 'pc-1', NULL, NULL),
               ('pool reset', 'queued', NULL, 'First available eligible PC', 'staff_reset_waiting_worker'),
               ('queued', 'queued', 'pc-2', 'Lab', NULL))
        SELECT ai_state.ticket FROM activity ai_state
        JOIN activity ai_job USING (ticket) JOIN activity ai_pc USING (ticket) JOIN activity ai_issue USING (ticket)
        WHERE ${predicate} ORDER BY ai_state.ticket`).all();
      expect(visible.map(row => row.ticket)).toEqual(["id fallback", "never assigned", "new handoff", "pool reset", "queued", "waiting"]);

      for (const view of ["ai_apply_attention", "ai_apply", "all"]) {
        await listApplicationQueue({ view });
        expect(vi.mocked(query).mock.lastCall![0]).not.toContain(`AND (${predicate})`);
      }
    } finally {
      db.close();
      vi.unstubAllEnvs();
    }
  });

  it("projects every workflow field referenced through the lateral alias", async () => {
    await listApplicationQueue({ page: 1, pageSize: 25 });

    const queryCalls = (query as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const dataQuery = queryCalls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes("w.id as workflow_id") && sql.includes("FROM application_ai_workflows"));

    expect(dataQuery).toBeDefined();
    const workflowLateral = dataQuery?.match(
      /LEFT JOIN LATERAL \(\s*SELECT ([\s\S]*?)\s+FROM application_ai_workflows[\s\S]*?\) w ON true/i,
    );
    expect(workflowLateral).toBeDefined();

    const projectedColumns = new Set(
      workflowLateral?.[1].split(",").map((column) => column.trim().toLowerCase()) ?? [],
    );
    const referencedColumns = new Set(
      [...(dataQuery?.matchAll(/\bw\.([a-z_][a-z0-9_]*)/gi) ?? [])]
        .map((match) => match[1].toLowerCase()),
    );

    expect(referencedColumns.size).toBeGreaterThan(0);
    for (const column of referencedColumns) {
      expect(projectedColumns, `workflow alias column ${column} must be selected in its lateral query`)
        .toContain(column);
    }
  });

  it("serializes queue rows and counts with parallel PostgreSQL workers disabled", async () => {
    const order: string[] = [];
    vi.mocked(query).mockImplementation(async () => {
      order.push("rows-start");
      await Promise.resolve();
      order.push("rows-finished");
      return [] as any;
    });
    vi.mocked(queryOne).mockImplementation(async () => {
      order.push("counts-start");
      return { all: 0, mine: 0, ae_review: 0, with_muse: 0, with_ae: 0, workflow: 0, failed: 0 } as any;
    });

    await listApplicationQueue({ page: 1, pageSize: 25 });

    expect(order).toEqual(["rows-start", "rows-finished", "counts-start"]);
    expect(vi.mocked(query).mock.calls[0][2]).toEqual({ maxParallelWorkersPerGather: 0, disableJit: true });
    expect(vi.mocked(queryOne).mock.calls[0][2]).toEqual({ maxParallelWorkersPerGather: 0, disableJit: true });
  });

  it("loads the visible page without waiting for aggregate counts", async () => {
    const rows = [{ id: "ticket-1" }, { id: "ticket-2" }];
    vi.mocked(query).mockResolvedValueOnce(rows as any);

    const result = await listApplicationQueue({ page: 1, pageSize: 25, includeStats: false });

    expect(result.items).toEqual(rows);
    expect(result.total).toBe(2);
    expect(vi.mocked(query)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(queryOne)).not.toHaveBeenCalled();
  });

  it("loads exact aggregate counts without hydrating queue rows", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ all: 18, mine: 4, ae_review: 3, with_muse: 2, with_ae: 2, workflow: 5, failed: 1 } as any);

    const result = await listApplicationQueue({ page: 1, pageSize: 25, includeItems: false, includeStats: true });

    expect(result.items).toEqual([]);
    expect(result.total).toBe(18);
    expect(vi.mocked(query)).not.toHaveBeenCalled();
    expect(vi.mocked(queryOne)).toHaveBeenCalledTimes(1);
  });

  it("selects the page before joining row details, so cost follows the page size", async () => {
    await listApplicationQueue({ page: 1, pageSize: 25 });
    const [sql] = vi.mocked(query).mock.calls[0];
    const page = sql.slice(sql.indexOf("ARRAY("), sql.indexOf("WITH ORDINALITY AS queue_page"));
    expect(page).toContain("LIMIT $17");
    for (const detail of ["application_ai_artifacts", "application_resume_versions", "application_resume_exports"]) {
      expect(page).not.toContain(detail);
      expect(sql.slice(sql.indexOf("WITH ORDINALITY AS queue_page"))).toContain(detail);
    }
    expect(sql.trimEnd()).toMatch(/ORDER BY queue_page\.position$/);
  });

  it("applies the verified native route filter before Easy Apply pagination and counting", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    try {
      vi.mocked(queryOne).mockResolvedValueOnce({ ai_apply_easy: 26 });
      const result = await listApplicationQueue({ view: "ai_apply_easy", page: 2, pageSize: 25 });
      const [rowsSql, rowParams] = vi.mocked(query).mock.calls[0];
      const [countsSql, countParams] = vi.mocked(queryOne).mock.calls[0];
      const predicate = nativeEasyApplySql();
      expect(rowsSql).toContain(`AND (${predicate})`);
      expect(countsSql).toContain(`FILTER (WHERE ${predicate})::int AS "ai_apply_easy"`);
      expect(rowsSql.indexOf(predicate)).toBeLessThan(rowsSql.indexOf("OFFSET"));
      expect(rowParams).toEqual([...(countParams ?? []), 25, 25]);
      expect(result.total).toBe(26);

      vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "false");
      await listApplicationQueue({ view: "ai_apply_easy" });
      for (const [sql] of [vi.mocked(query).mock.lastCall!, vi.mocked(queryOne).mock.lastCall!]) {
        expect(sql).not.toContain("job_easy_apply_checks");
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("pins linked ticket rows and counts, including when another filter binds a parameter", async () => {
    const ticket = "79eee42e-11be-4003-a04d-2eb08b83e7bb";
    await listApplicationQueue({ applicationId: ticket, qcStatus: "qualified" });
    for (const [statement, params] of [vi.mocked(query).mock.calls[0], vi.mocked(queryOne).mock.calls[0]]) {
      expect(statement).toContain("rq.status = $16");
      expect(statement).toContain("a.id = $17::uuid");
      expect(params?.slice(15, 17)).toEqual(["qualified", ticket]);
    }
  });

  it("checks the current approval receipt on ready evidence tickets without changing queue counts", async () => {
    await listApplicationQueue({ page: 1, pageSize: 25 });
    const [dataSql] = vi.mocked(query).mock.calls[0];
    const [statsSql] = vi.mocked(queryOne).mock.calls[0];
    expect(dataSql).toContain("IN ('ready_for_application', 'ready_for_muse', 'grunter_apply') AND a.applied_at IS NULL THEN");
    expect(dataSql).toContain("release_workflow.id = a.ai_workflow_id");
    expect(dataSql).toContain("release_workflow.config_snapshot->>'pipelineVariant' = 'resume_evidence_v2'");
    expect(dataSql).toContain("approved_pdf.application_id = a.id AND approved_pdf.resume_version_id = rv.id");
    expect(dataSql).toContain("approved_pdf.content_sha256 = to_jsonb(rv)->'release_receipt'->>'pdfHash'");
    expect(dataSql).toContain("AND approved_pdf.id IS NULL");
    expect(dataSql).toContain("approved_pdf.storage_provider = 'approved_pdf_staging'");
    expect(dataSql).toContain("to_jsonb(rv)->'release_receipt'->>'revision'");
    expect(dataSql).toContain("ELSE FALSE END AS resume_approval_required");
    expect(statsSql).not.toContain("resume_approval_required");
  });

  it("applies the selected fit score band to rows, total, and queue counts", async () => {
    await listApplicationQueue({ page: 1, pageSize: 25, fitScoreBand: "8_10" });

    const dataSql = String((query as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    const countAndStatsSql = (queryOne as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map(([sql]) => String(sql));

    expect(dataSql).toContain("ROUND(COALESCE(");
    expect(dataSql).toContain("application_qualification_fit");
    expect(dataSql).toContain(">= 8");
    expect(dataSql).toContain("<= 10");

    expect(countAndStatsSql).toHaveLength(1);
    expect(countAndStatsSql[0]).toContain('AS "ae_review"');
    expect(countAndStatsSql[0]).toContain('AS "failed"');
    for (const sql of countAndStatsSql) {
      expect(sql).toContain("application_qualification_fit");
      expect(sql).toContain(">= 8");
      expect(sql).toContain("<= 10");
    }
  });

  it.each(["qualified", "not_checked"] as const)("filters QC state across all editable AE stages (%s)", async (qcStatus) => {
    await listApplicationQueue({ page: 1, pageSize: 25, qcStatus });

    const [dataSql, dataParams] = vi.mocked(query).mock.calls[0];
    const [statsSql, statsParams] = vi.mocked(queryOne).mock.calls[0];
    const editableStages = "COALESCE(a.application_stage, a.ae_stage) IN ('in_ai_pipeline', 'ready_for_review', 'ready_for_application')";
    expect(dataSql).toContain(editableStages);
    expect(statsSql).toContain(editableStages);

    if (qcStatus === "not_checked") {
      expect(dataSql).toContain("rq.application_id IS NULL");
      expect(dataParams?.slice(-2)).toEqual([0, 25]);
      expect(statsParams).toHaveLength(15);
    } else {
      expect(dataSql).toContain("rq.status = $16");
      expect(dataParams?.slice(-3)).toEqual(["qualified", 0, 25]);
      expect(statsParams?.at(-1)).toBe("qualified");
    }
  });

  it("can isolate queue rows without a numeric fit score", async () => {
    await listApplicationQueue({ page: 1, pageSize: 25, fitScoreBand: "no_score" });

    const dataSql = String((query as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    const countSql = String((queryOne as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);

    expect(dataSql).toContain("IS NULL");
    expect(countSql).toContain("IS NULL");
    expect(countSql).toContain("application_qualification_fit");
  });

  it("uses the filtered view count and a shared cutoff for a half-hour activity window", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ all: 4, ae_review: 2, failed: 1 });
    const before = Date.now();
    const result = await listApplicationQueue({ view: "ae_review", timeWindowMinutes: 30 });
    const [rowsSql, rowsParams] = vi.mocked(query).mock.calls[0];
    const [countsSql, countsParams] = vi.mocked(queryOne).mock.calls[0];
    const cutoff = Date.parse(String(rowsParams?.[12]));
    expect(cutoff).toBeGreaterThanOrEqual(before - 30 * 60_000);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 30 * 60_000);
    expect(countsParams).toEqual(rowsParams?.slice(0, -2));
    expect(rowsSql).toContain("review_entry.pending_since >= settings.cutoff");
    expect(countsSql).toContain("w.updated_at >= settings.cutoff");
    expect(result.total).toBe(2);
    expect(result.stats).toMatchObject({ all: 4, pendingAeReview: 2, failed: 1 });
  });

  it.each([
    [undefined, "DESC"],
    ["ae_review_pending_newest", "DESC"],
    ["ae_review_pending", "ASC"],
    ["unknown", "DESC"],
  ])("sorts AE review entries for %s before pagination (%s)", async (requestedSort, direction) => {
    await listApplicationQueue({ page: 2, pageSize: 25, sort: parseQueueSort(requestedSort) });
    const [sql, params] = vi.mocked(query).mock.calls[0];
    expect(sql).toContain(`ORDER BY CASE WHEN COALESCE(a.application_stage, a.ae_stage) = 'ready_for_review' THEN 0 ELSE 1 END,
      review_entry.pending_since ${direction} NULLS LAST`);
    expect(sql).toMatch(/a\.id ASC\s+OFFSET \$16 LIMIT \$17/);
    expect(params?.slice(-2)).toEqual([25, 25]);
    // Re-entering review starts a new wait; a same-stage update must not.
    expect(sql).toContain("h.to_stage = 'ready_for_review'");
    expect(sql).toContain("h.from_stage IS DISTINCT FROM h.to_stage");
    expect(sql).toContain("ORDER BY h.changed_at DESC LIMIT 1");
    expect(sql).toMatch(/a\.ae_stage_updated_at,\s*CASE WHEN a\.application_stage = 'ready_for_review' THEN a\.application_stage_changed_at END,\s*a\.created_at/);
  });

  it("changes only row ordering when selecting oldest instead of newest", async () => {
    const filters = { view: "ae_review", stage: "ready_for_review", candidateId: "candidate-1", owner: "ae-1", fitScoreBand: "8_10", timeWindowMinutes: 30 };
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-06T01:00:00Z"));
    try {
      await listApplicationQueue({ ...filters, sort: "ae_review_pending_newest" });
      await listApplicationQueue({ ...filters, sort: "ae_review_pending" });
      const rows = vi.mocked(query).mock.calls;
      const counts = vi.mocked(queryOne).mock.calls;
      expect(rows[0][1]).toEqual(rows[1][1]);
      expect(rows[0][0].replace("pending_since DESC NULLS LAST", "pending_since ASC NULLS LAST")).toBe(rows[1][0]);
      expect(counts[0]).toEqual(counts[1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the current canonical stage for pending membership, falling back for legacy tickets", async () => {
    await listApplicationQueue({ view: "ae_review", stage: "ready_for_review" });
    const [rowsSql] = vi.mocked(query).mock.calls[0];
    const [countsSql] = vi.mocked(queryOne).mock.calls[0];
    for (const sql of [rowsSql, countsSql]) {
      expect(sql).toContain("COALESCE(a.application_stage, a.ae_stage) = 'ready_for_review'");
      expect(sql).toContain("($8 = '' OR COALESCE(a.application_stage, a.ae_stage) = $8 OR ($8 = 'ae_queue'");
      expect(sql).not.toContain("AND a.ae_stage = 'ready_for_review'");
    }
  });

  it.each(["final_score", "average_score"] as const)("retains both score directions for %s", async (sort) => {
    for (const direction of ["asc", "desc"] as const) {
      await listApplicationQueue({ sort, sortDirection: direction });
      const [sql] = vi.mocked(query).mock.calls.at(-1)!;
      expect(sql).toContain(`ORDER BY ${sort === "final_score" ? "workflow_score" : "average_score"} ${direction.toUpperCase()} NULLS LAST`);
    }
  });
});
