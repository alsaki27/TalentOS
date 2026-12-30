import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Permanent guard for one business rule:
 *
 *   The existing TalentOS workflow stays as it is until a ticket reaches Ready for AE
 *   Application (application stage `ready_for_application`, read as
 *   COALESCE(a.application_stage, a.ae_stage)). Only from that stage may the AI Apply
 *   automation pick a ticket up. The automation must never change anything about a
 *   ticket before that stage, and must never pick up applied tickets.
 *
 * Part 1 asserts that every statement that selects work for a worker carries the
 * ready_for_application predicate and the applied_at / ae_applied_at IS NULL conditions.
 * Part 2 lists every write to applications / jobs (and their history tables) in
 * AI Apply and agent code. A new write fails the test until a human reviews it and adds
 * it to the allowlist with a justification.
 */

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[] = [];
  try { entries = readdirSync(path.join(root, dir)); } catch { return out; }
  for (const name of entries) {
    const relative = `${dir}/${name}`;
    if (statSync(path.join(root, relative)).isDirectory()) walk(relative, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(relative);
  }
  return out;
}

/** Source text from the line that starts `start` up to (not including) `end`. */
function slice(source: string, start: string, end?: string): string {
  const from = source.indexOf(start);
  expect(from, `missing marker: ${start}`).toBeGreaterThanOrEqual(0);
  const to = end ? source.indexOf(end, from + start.length) : source.length;
  expect(to, `missing marker: ${end}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

const NOT_APPLIED = /a\.applied_at\s+IS\s+NULL\s+AND\s+a\.ae_applied_at\s+IS\s+NULL/i;

describe("entry gate: statements that select work for a worker", () => {
  const routing = read("src/server/services/aiApplyRoutingService.ts");
  const backlog = read("src/server/services/aiApplyBacklogService.ts");
  const queue = read("src/server/services/browserWorkerQueueService.ts");
  const recoveryEvidence = read("src/server/services/aiApplyRecoveryEvidence.ts");
  const staffRecovery = read("src/server/services/aiApplyStaffRecovery.ts");

  it("browser worker READY constant requires ready_for_application and not applied", () => {
    const ready = slice(queue, "const READY = `", "const manualReady");
    expect(ready).toMatch(/COALESCE\(a\.application_stage, a\.ae_stage\) = 'ready_for_application'/);
    expect(ready).toMatch(/a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/);
    expect(ready).toMatch(/a\.status IN \('ready_for_application','assigned','in_progress','stacked'\)/);
  });

  it("claim eligibility, manual enqueue and lease validation all build on READY", () => {
    // Claim and protected reads build BOUND at runtime so route pin checks read current flags.
    const boundBuilder = slice(queue, "export function browserQueueBoundSql()", "// Preserve the import");
    expect(boundBuilder).toMatch(/return `\$\{READY\}/);
    expect(boundBuilder).toContain("AND (((to_jsonb(q)->>'application_route_id') IS NULL AND ${pinnedJobUrlSql()} = q.job_url) ${routeBound})");
    expect(queue).toMatch(/export const BOUND = browserQueueBoundSql\(\)/);
    expect(queue).toMatch(/const manualReady = `\$\{READY\} AND/);
    const claim = slice(queue, "export async function claimBrowserQueueJob", "async function getQueueLease");
    expect(claim).toMatch(/\$\{BOUND_JOINS\}/);
    expect(claim).toMatch(/\$\{browserQueueBoundSql\(\)\}/);
    // The only place a claim can become `leased` joins the BOUND-filtered `eligible` CTE.
    expect(claim).toMatch(/FROM changed JOIN eligible e ON e\.id = changed\.id[\s\S]*?WHERE changed\.status = 'leased'/);
    const lease = slice(queue, "async function getQueueLease", "export async function withQueueLease");
    expect(lease).toMatch(/\$\{browserQueueBoundSql\(\)\}/);
    expect(slice(queue, "export async function enqueueBrowserQueueJob", "export function workerHash")).toMatch(/WHERE a\.id = \$1 AND \$\{manualReady\}/);
    // Recording a prepared / missing-answer result re-checks BOUND too.
    const result = slice(queue, "export async function recordBrowserQueueResult", "export async function reportReviewDraftLoss");
    expect(result).toMatch(/AND EXISTS \(SELECT 1 FROM applications a \$\{SOURCE_JOINS\} WHERE a\.id = q\.application_id AND \$\{browserQueueBoundSql\(\)\}\s+\$\{isAiApplyQueueEnabled\(\) \? `AND \$\{reviewRecoveryStillOwnedSql\(\)\}` : ""\}\)/);
    // A restored Review also requires the exact original prepared run and
    // continuing ownership at claim, protected reads, and successful result.
    expect(claim).toContain("AND ${reviewRecoveryStillOwnedSql()}");
    expect(lease).toContain("AND ${reviewRecoveryStillOwnedSql()}");
    const recovery = slice(queue, "const reviewRecoveryStillOwnedSql", "export function preparationScope");
    expect(recovery).toContain("${reviewRecoveryJoin} AND ${reviewStillOwned}");
    expect(recovery).toContain("(newer.created_at,newer.id)>(q.created_at,q.id)");
  });

  it("routeAiApplyTicket: the enqueue source uses READY and the decision refuses non-ready and applied tickets", () => {
    const route = slice(routing, "export async function routeAiApplyTicket", "export async function dispatchReviewedAiTicket");
    // The only INSERT into the worker queue selects from `source` joined to a decision with no refusal reason.
    const inserts = route.match(/INSERT INTO browser_worker_queue_jobs/g) ?? [];
    expect(inserts).toHaveLength(1);
    expect(route).toMatch(/FROM source s CROSS JOIN candidate_workers w JOIN decision d ON d\.reason IS NULL/);
    expect(route).toMatch(/await buildRoutingDecision\(/);
    // The non-recovery decision still enforces READY. The desk guard adds a
    // second refusal for stale evidence or a different worker under the lock.
    expect(route).toContain("const statement = `${decision(false, deskGuard)}, enqueued AS");
    expect(route).toContain("WHERE current_desk.decision='check_preparation' AND current_desk.available_worker=$4");
    expect(route).toContain("AND current_desk.revision_key=$${params.push(options.deskRevision)}");
    expect(route).toContain("THEN 'staff_handoff_changed'");
    const builder = slice(routing, "async function buildRoutingDecision", "// Strip posting paths");
    const source = slice(builder, "), source AS MATERIALIZED (", "), decision AS MATERIALIZED (");
    expect(queue).toMatch(/export const browserQueueSnapshotSql = \{ sourceJoins: SOURCE_JOINS, ready: READY,/);
    expect(source).toMatch(/WHERE a\.id=\$1 AND \$\{ticketEnrollment\} AND \$\{snapshot\.ready\} AND \$\{url\} IS NOT NULL/);
    // The reset and ordinary routing decisions both refuse non-ready or applied tickets.
    const refusals = builder.match(/COALESCE\(a\.application_stage,a\.ae_stage,''\) <> 'ready_for_application' OR a\.applied_at IS NOT NULL\s+OR a\.ae_applied_at IS NOT NULL OR a\.status NOT IN \('ready_for_application','assigned','in_progress','stacked'\)\s+OR a\.source_type='custom_interview' THEN 'ticket_not_ready'/g) ?? [];
    expect(refusals.length).toBe(2);
    // The stale-queue-job expiry for a reset only runs while the ticket is still ready and unapplied.
    expect(route).toMatch(/coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'\s+AND a\.applied_at IS NULL AND a\.ae_applied_at IS NULL\)/);
  });

  it("a reviewed visual case enters through the same READY source and a fresh locked approval", () => {
    const release = slice(routing, "export async function releaseVisualCase", "export async function routeAiApplyTicket");
    expect(release).toMatch(/await buildRoutingDecision\(/);
    expect(release).toMatch(/const enqueue=.\$\{decision\(\)\}, checked AS MATERIALIZED/);
    expect(release).toMatch(/FROM source s JOIN decision d ON d\.id=s\.id AND d\.reason IS NULL/);
    expect(release).toMatch(/JOIN checked r ON r\."applicationId"=s\.id AND r\."accessId"=s\.portal_access_id/);
    expect(release).toMatch(/WHERE r\.reason IS NULL AND r\.revision=\$\{approval\} AND r\.answer_pin IS NOT NULL/);
    expect(release).toMatch(/FROM applications WHERE id=\$1 FOR UPDATE/);
    expect(release).toMatch(/AND s\.policy->>'kind'='ats_preparation' AND s\.url=r\."jobUrl"/);
  });

  it("bulk reset activity selection is limited to ready, unapplied tickets", () => {
    const bulk = slice(routing, "function bulkResetActivity", "export async function resetAiApplyActivity");
    expect(bulk).toMatch(/COALESCE\(a\.application_stage,a\.ae_stage\)='ready_for_application' AND a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/);
  });

  it("dispatchReviewedAiTicket, recoverPendingAiHandoff and dispatchPendingAiReset only hand over to the gated route", () => {
    const dispatch = slice(routing, "export async function dispatchReviewedAiTicket", "// The claims endpoint authenticates");
    expect(dispatch).toMatch(/reason='review_handoff_pending'/);
    expect(dispatch).toMatch(/await routeAiApplyTicket\(/);
    // No direct queue insert or application write in the dispatch helpers.
    expect(dispatch).not.toMatch(/INSERT INTO browser_worker_queue_jobs|UPDATE applications/i);
    const pickup = slice(routing, "export async function dispatchPendingAiReset", "export async function recoverPendingAiHandoff");
    expect(pickup).toMatch(/h\.reason='staff_reset_waiting_worker'/);
    expect(pickup).toMatch(/await routeAiApplyTicket\([\s\S]*?dispatching: true/);
    expect(pickup).not.toMatch(/INSERT INTO browser_worker_queue_jobs|UPDATE applications/i);
    const recover = slice(routing, "export async function recoverPendingAiHandoff");
    expect(recover).toMatch(/await dispatchReviewedAiTicket\(/);
    expect(recover).not.toMatch(/INSERT INTO browser_worker_queue_jobs|UPDATE applications/i);
  });

  it("discoverReviewedTicket only considers ready, unapplied tickets before it writes a handoff", () => {
    const discover = slice(backlog, "export async function discoverReviewedTicket");
    const reviewed = slice(discover, "), reviewed AS MATERIALIZED (", "), assessed AS MATERIALIZED (");
    expect(reviewed).toMatch(/coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'/);
    expect(reviewed).toMatch(NOT_APPLIED);
    // Every later CTE that writes (reported/created handoffs) reads only from assessed / locked, which derive from reviewed.
    expect(discover).toMatch(/FROM assessed/);
    expect(discover).toMatch(/FROM locked/);
    expect(discover).toMatch(/FROM locked_blockers/);
    expect(discover).not.toMatch(/INSERT INTO browser_worker_queue_jobs|UPDATE applications/i);
    // The final dispatch re-enters the gated route.
    expect(discover).toMatch(/await dispatchReviewedAiTicket\(\s*discovered\.application_id,\s*atsOnly\s*\?\s*atsOrigins\s*:\s*undefined\s*\)/);
  });

  it("staff recovery blocks are scoped to ready, unapplied tickets", () => {
    const block = slice(recoveryEvidence, "export const currentAiBlockSql", "// Fact revisions have mutable");
    expect(block).toMatch(/a\.applied_at IS NULL AND a\.ae_applied_at IS NULL AND coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'/);
    // Every recovery entry reads blocks through currentAiBlockSql() or the READY snapshot.
    expect(staffRecovery).toMatch(/\$\{currentAiBlockSql\(\)\}/);
    expect(slice(staffRecovery, "async function recoverExpiredBrowserGrant", "export async function recoverForPollingPc"))
      .toMatch(/\$\{browserQueueSnapshotSql\.ready\}/);
    // Resuming goes through the gated route; recovery never inserts queue jobs itself.
    expect(staffRecovery).not.toMatch(/INSERT INTO browser_worker_queue_jobs/);
  });

  it("other AI Apply statements that act on a ticket carry the predicate", () => {
    const claimRoute = read("src/app/api/ae-assist/answer-tickets/[id]/claim/route.ts");
    expect(claimRoute).toMatch(/COALESCE\(a\.application_stage,a\.ae_stage\)='ready_for_application'/);
    expect(claimRoute).toMatch(NOT_APPLIED);
    const answers = read("src/server/services/aiApplyTicketAnswers.ts");
    expect(answers).toMatch(/a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/);
    expect(answers).toMatch(/COALESCE\(a\.application_stage,a\.ae_stage\) = 'ready_for_application'/);
    const repo = read("src/server/repositories/applicationsRepository.ts");
    // The review handoff insert (the only thing that makes a ticket visible to the automation) is gated.
    const handoff = slice(repo, "handoff AS (", "ON CONFLICT(application_id) DO UPDATE SET requested_by=EXCLUDED.requested_by, created_at=now()");
    expect(handoff).toMatch(/WHERE COALESCE\(application_stage,ae_stage\)='ready_for_application'/);
    expect(handoff).toMatch(/applied_at IS NULL AND ae_applied_at IS NULL/);
    expect(handoff).toMatch(/aiApplyEnrollmentSql\("changed"\)/);
  });

  it("the review_ready event is only produced from the gated handoff rows", () => {
    const repo = read("src/server/repositories/applicationsRepository.ts");
    expect(repo).toMatch(/SELECT changed\.id AS application_id, changed\.candidate_id, NULL::text AS request_id\s+FROM changed JOIN handoff ON handoff\.application_id=changed\.id/);
  });

  it("ticket_routed events are emitted only from rows the router actually enqueued", () => {
    const route = slice(routing, "export async function routeAiApplyTicket", "export async function dispatchReviewedAiTicket");
    expect(route).toMatch(/SELECT source\.id AS application_id, source\.candidate_id, enqueued\.id::text AS request_id\s+FROM source CROSS JOIN enqueued/);
  });

  it("email_triaged receipt events are scoped to applications that already have an ai_apply queue job", () => {
    const gmail = read("src/server/services/gmailSyncService.ts");
    const scope = slice(gmail, "// Receipts are evidence-only.", "// Inbox triage is committed on its own");
    expect(scope).toMatch(/EXISTS \(SELECT 1 FROM browser_worker_queue_jobs q WHERE q\.application_id=a\.id\s+AND to_jsonb\(q\)->>'queue_lane'='ai_apply'\)/);
    // The event is only pushed inside the `if (matched && ...)` branch that follows that query.
    expect(scope).toMatch(/if \(matched && isVerifiedConfirmation/);
    expect(scope.indexOf("ticketEvents.push")).toBeGreaterThan(scope.indexOf("if (matched && isVerifiedConfirmation"));
    expect((gmail.match(/eventType: "email_triaged"/g) ?? []).length).toBe(1);
    // Nothing else in the repository emits it.
    const emitters = [...walk("src/server"), ...walk("src/app"), ...walk("src/lib")]
      .filter(file => /["']email_triaged["']/.test(read(file)) && !/subscriptions|Dispatcher|Contracts|ticketEvents|gmailSyncService/.test(file));
    expect(emitters).toEqual([]);
  });

  it("ticket event subscriptions only trigger agents that read the event's own ticket", () => {
    const subscriptions = read("src/server/services/aiApplyAgents/subscriptions.ts");
    const eventTypes = [...subscriptions.matchAll(/^\s+([a-z_]+): \[/gm)].map(match => match[1]).sort();
    // Adding an event type means a new way into the automation: review its source before updating this list.
    expect(eventTypes).toEqual(["agent_answer_matched", "candidate_question_requested", "candidate_reply_ingested",
      "email_triaged", "ticket_routed", "worker_result_stored"]);
  });

  // Fixed in the release: acceptance requires the ticket to still be at Ready for AE Application and unapplied.
  it("destination acceptance re-checks ready_for_application and unapplied before it updates the job", () => {
    const desk = read("src/server/services/aiApplyAgents/aiApplySuggestionDesk.ts");
    const apply = slice(desk, "export async function applyAiApplyDestinationSuggestionForViewer");
    const target = slice(apply, "WITH target AS MATERIALIZED (", "), updated_job AS (");
    expect(target).toMatch(/ready_for_application/);
    expect(target).toMatch(/applied_at IS NULL/);
  });
});

// --------------------------------------------------------------------------------------------
// Part 2: every write to applications / jobs (and their history tables) in AI Apply code.

const SCOPE_DIRS = [
  "src/server/services/aiApplyAgents",
  "src/server/services/accountRecovery",
  "src/app/api/ae-assist",
  "src/app/api/automation",
  "src/app/api/ai-apply-queue",
  "src/app/api/browser-worker",
  "src/lib/ai/ai-apply-agents",
];
const SCOPE_PREFIXES = [
  "src/server/services/aiApply",
  "src/server/services/browserWorker",
  "src/server/services/accountRecovery",
  "src/server/services/employerAccountRecovery",
];

function scopeFiles(): string[] {
  const files = new Set<string>();
  for (const dir of SCOPE_DIRS) walk(dir).forEach(file => files.add(file));
  for (const file of walk("src/server/services")) if (SCOPE_PREFIXES.some(prefix => file.startsWith(prefix))) files.add(file);
  return [...files].sort();
}

const WRITE = /\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?(?:public\.)?"?(applications|jobs|application_events|application_stage_history)"?(?![\w])/gi;

type Allowed = {
  file: string;
  verb: string;
  table: string;
  count: number;
  why: string;
  gate: RegExp[];
  readySource?: { start: string; end: string; predicate: RegExp };
};

/**
 * Reviewed writes. `gate` patterns must appear within the surrounding statement window, which is
 * how this test keeps each write bound to the same entry gate rather than just counted.
 */
const ALLOWED_WRITES: Allowed[] = [
  {
    file: "src/server/services/aiApplyStaffRecovery.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "Staff 'take over' of an AI-blocked run sets the assignee; it is restricted to `held` = currentAiBlockSql(), which only returns ready_for_application and unapplied tickets.",
    gate: [/WITH held AS \(\$\{currentAiBlockSql\(\)\}/, /owned AS \(/],
  },
  {
    file: "src/server/services/aiApplyManualPacket.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "An explicit staff takeover assigns an eligible Ready ticket to its operator. Only a newly inserted manual packet under the ticket lock can supply the assignment. No application stage is written.",
    gate: [
      /SELECT id FROM applications WHERE id=\$1 FOR UPDATE/,
      /WITH snapshot AS MATERIALIZED \(\$\{contextSql\}\)/,
      /FROM snapshot s WHERE s\.permitted AND s\.editable AND s\.revision=\$4 AND s\.problem IS NULL/,
      /FROM eligible\s+WHERE state='available' AND \$5='take_over'/,
      /UPDATE applications a SET assigned_to_user_id=\$2,assigned_to=staff\.display_name\s+FROM started s,profiles staff WHERE a\.id=s\.application_id AND staff\.user_id=\$2 AND staff\.is_active/,
    ],
    readySource: {
      start: "const contextSql = `",
      end: "function safePosting",
      predicate: /WHERE a\.id=\$1 AND \$\{snapshot\.ready\} AND a\.source_type IS DISTINCT FROM 'custom_interview'/,
    },
  },
  {
    file: "src/server/services/aiApplyHumanProof.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "A human report of submission assigns a previously unassigned Ready ticket when the current exact manual Review supports a newly created proof hold. No application stage is written.",
    gate: [
      /q\.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'/,
      /a\.assigned_to_user_id=\$2 OR \(a\.assigned_to_user_id IS NULL AND \$\{receiptManager\}\)/,
      /a\.applied_at IS NULL AND a\.ae_applied_at IS NULL AND coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'/,
      /statement_timestamp\(\),statement_timestamp\(\) FROM review/,
      /UPDATE applications a SET assigned_to_user_id=\$2,assigned_to=r\.display_name\s+FROM review r,held h WHERE a\.id=h\.application_id AND r\.id=h\.review_request_id AND a\.assigned_to_user_id IS NULL/,
    ],
  },
  {
    file: "src/server/services/browserWorkerSubmissionService.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "Records the verified AI submission (ready_for_application -> applied); eligible_application requires ready stage, no applied_at and no ae_applied_at, under the reservation lock. This is the automation's own terminal write and never touches earlier stages.",
    gate: [/coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'/, /a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/],
  },
  {
    file: "src/server/services/browserWorkerSubmissionService.ts", verb: "INSERT INTO", table: "application_events", count: 1,
    why: "Audit row for the submission above; selects FROM changed (the gated UPDATE's RETURNING rows).",
    gate: [/FROM changed/],
  },
  {
    file: "src/server/services/browserWorkerSubmissionService.ts", verb: "INSERT INTO", table: "application_stage_history", count: 1,
    why: "Stage history row for the submission above (ready_for_application -> applied); selects FROM changed.",
    gate: [/'ready_for_application','applied'/, /FROM changed/],
  },
  {
    file: "src/server/services/browserWorkerReviewSubmitted.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "Records a staff member's own submission after the worker sees the employer's confirmation for that exact posting (ready_for_application -> applied); requires the worker's own prepared Review, ready stage, no applied_at, no staff takeover and no worker attempt, under the application lock.",
    gate: [/coalesce\(a\.application_stage,a\.ae_stage\)='ready_for_application'/, /a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/,
      /NOT \(\$\{aiApplyManualTakeoverSql\("a"\)\}\)/, /confirmsPosting\(source\[0\]\.jobUrl, body\.confirmationUrl\)/],
  },
  {
    file: "src/server/services/browserWorkerReviewSubmitted.ts", verb: "INSERT INTO", table: "application_events", count: 1,
    why: "Audit row for the submission above; selects FROM changed (the gated UPDATE's RETURNING rows).",
    gate: [/FROM changed/],
  },
  {
    file: "src/server/services/browserWorkerReviewSubmitted.ts", verb: "INSERT INTO", table: "application_stage_history", count: 1,
    why: "Stage history row for the submission above (ready_for_application -> applied); selects FROM changed.",
    gate: [/'ready_for_application','applied'/, /FROM changed/],
  },
  {
    file: "src/app/api/ae-assist/answer-tickets/[id]/claim/route.ts", verb: "UPDATE", table: "applications", count: 1,
    why: "An AE claims an answer ticket by assigning it to themself; requires ready_for_application, unapplied, and a current ai_apply needs_human run that is missing answers.",
    gate: [/COALESCE\(a\.application_stage,a\.ae_stage\)='ready_for_application'/, /a\.applied_at IS NULL AND a\.ae_applied_at IS NULL/],
  },
  {
    file: "src/server/services/aiApplyAgents/aiApplySuggestionDesk.ts", verb: "UPDATE", table: "jobs", count: 1,
    why: "An AE-approved destination suggestion rewrites the shared jobs.apply_url (source_url kept). Only for a proposed suggestion whose ticket is still at ready_for_application and unapplied, re-checked inside the locked update.",
    gate: [/ai_apply_destination_resolver/, /s\.status='proposed'/, /ready_for_application/, /app\.applied_at IS NULL/],
  },
];

function windowAround(source: string, index: number) {
  return source.slice(Math.max(0, index - 2600), Math.min(source.length, index + 1800));
}

describe("entry gate: allowlist of writes to applications / jobs in AI Apply and agent code", () => {
  const found: { file: string; verb: string; table: string; index: number; source: string }[] = [];
  for (const file of scopeFiles()) {
    const source = read(file);
    for (const match of source.matchAll(WRITE)) {
      found.push({ file, verb: match[1].replace(/\s+/g, " ").toUpperCase(), table: match[2].toLowerCase(), index: match.index!, source });
    }
  }
  const key = (file: string, verb: string, table: string) => `${file} :: ${verb} ${table}`;

  it("scans a non-trivial set of files", () => {
    const files = scopeFiles();
    expect(files.length).toBeGreaterThan(40);
    for (const expected of ["src/server/services/aiApplyRoutingService.ts", "src/server/services/browserWorkerQueueService.ts",
      "src/server/services/aiApplyAgents/aiApplyOutboxDispatcher.ts", "src/app/api/ae-assist/suggestions/route.ts"]) {
      expect(files).toContain(expected);
    }
  });

  it("every write is on the reviewed allowlist, with the exact expected count", () => {
    const actual: Record<string, number> = {};
    for (const write of found) actual[key(write.file, write.verb, write.table)] = (actual[key(write.file, write.verb, write.table)] ?? 0) + 1;
    const expected: Record<string, number> = {};
    for (const entry of ALLOWED_WRITES) expected[key(entry.file, entry.verb, entry.table)] = entry.count;
    // A new or changed write must be reviewed against the entry gate and then added above.
    expect(actual).toEqual(expected);
  });

  it("every allowlisted entry has a justification", () => {
    for (const entry of ALLOWED_WRITES) expect(entry.why.length, entry.file).toBeGreaterThan(40);
  });

  it("each allowlisted write is still wrapped by its entry gate (except the documented gap)", () => {
    for (const entry of ALLOWED_WRITES) {
      for (const write of found.filter(item => item.file === entry.file && item.verb === entry.verb && item.table === entry.table)) {
        const around = windowAround(write.source, write.index);
        for (const gate of entry.gate) expect(around, `${entry.file} ${entry.verb} ${entry.table} lost ${gate}`).toMatch(gate);
      }
    }
  });

  it("every allowlisted write statement carries the ready_for_application predicate", () => {
    for (const entry of ALLOWED_WRITES.filter(item => item.table === "applications" || item.table === "jobs")) {
      for (const write of found.filter(item => item.file === entry.file && item.verb === entry.verb && item.table === entry.table)) {
        const around = windowAround(write.source, write.index);
        const source = entry.readySource;
        const gated = source
          ? source.predicate.test(slice(write.source, source.start, source.end))
          : /ready_for_application/.test(around) || /currentAiBlockSql\(\)/.test(around);
        expect(gated, `${entry.file} ${entry.verb} ${entry.table}`).toBe(true);
      }
    }
  });

  it("AI Apply code does not call the generic application / job write helpers", () => {
    const writers = /\b(updateApplication|applicationUpdateStatement|createApplication|bulkCreateApplications|deleteApplication|updateJob|createJob|bulkCreateJobs|deleteJob|upsertJobs?|setApplicationStage|updateApplicationStatus)\b/;
    const offenders = scopeFiles().filter(file => {
      const source = read(file);
      return /from\s+["'](?:@\/server\/repositories\/(?:applications|jobs)Repository|@\/server\/services\/applicationStatusService|\.\.\/repositories\/(?:applications|jobs)Repository)["']/.test(source)
        && writers.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it("scoped code only imports read-only members from the applications and jobs repositories", () => {
    const imports: Record<string, string[]> = {};
    for (const file of scopeFiles()) {
      for (const match of read(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](?:@\/server\/repositories\/|\.\.?\/(?:\.\.\/)?repositories\/)(applicationsRepository|jobsRepository)["']/g)) {
        imports[file] = [...(imports[file] ?? []), ...match[1].split(",").map(name => name.trim()).filter(Boolean)];
      }
    }
    // Read helpers and SQL fragments only. Anything new that writes must be reviewed.
    expect(imports).toEqual({
      "src/server/services/aiApplySiteSummary.ts": ["APPLICATION_QUEUE_TICKET_SOURCE_SQL"],
    });
  });
});
