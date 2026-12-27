// Orchestrates the multi-agent JOB CEO job-ingestion pipeline.
// Each stage runs in a single invocation, then the dispatcher picks up the next.
// Uses ai_agent_configs for runtime parameters.

import type { AiProvider } from "@/lib/ai/provider";
import { callWithUsageTracking, type CallContext } from "@/lib/ai/routing";
import type { JobCeoAgentId, JobCeoAgentContext, JobCeoRunStatus } from "@/lib/ai/job-agents/types";
import { JOB_CEO_CONFIG_DEFAULTS } from "@/lib/ai/job-agents/constants";
import { runQueryScout } from "@/lib/ai/job-agents/queryScout";
import { runQaBouncer } from "@/lib/ai/job-agents/qaBouncer";
import { runDeepFetch } from "@/lib/ai/job-agents/deepFetch";
import { runMatchmaker } from "@/lib/ai/job-agents/matchmaker";
import { runCeoOrchestrator } from "@/lib/ai/job-agents/ceoOrchestrator";
import { loadCandidateSummaries } from "@/lib/ai/job-agents/loadCandidateSummaries";
import type { AgentOptions } from "@/lib/ai/application-agents/types";
import { findAgentConfigByAutomationId } from "@/server/repositories/aiAgentConfigRepository";
import { createJob } from "@/server/repositories/jobsRepository";
import { notifyBatchDuplicateSummary } from "@/lib/jobDuplicateNotify";
import { syncCompanyDirectoryFromJobs } from "@/lib/companyDirectory";
import {
  createRun,
  findRunById,
  updateRunStatus,
  bumpRunCounts,
  findEarliestActiveRun,
  type JobCeoRunRow,
} from "@/server/repositories/jobCeoRunRepository";
import {
  insertStaged,
  claimNextStagedBatch,
  updateStaged,
  removeDedupSignature,
  countByStage as countStagedByStage,
} from "@/server/repositories/jobCeoStagingRepository";
import { createProposal, supersedePendingFor } from "@/server/repositories/agentConfigProposalRepository";
import { logActivity } from "@/lib/activity";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { query } from "@/server/db/neon";

// Items per dispatch call for fast stages (QA, matchmaking).
const BATCH_SIZE = 20;

// Deep fetch processes fewer per batch — each job can take up to ~230s worst case now
// (3-layer scrape cascade up to 185s, deliberately widened to give genuinely slow
// JS-heavy ATS pages more time to render, + up to 45s for the AI extraction call that
// follows it — see fetchJobPage.ts/deepFetch.ts; the scrape phase runs unbounded by the
// AI call's own timeout, they're sequential, not nested).
// With DEEP_FETCH_CONCURRENCY=3 and 3 items: ceil(3/3)=1 round × 230s = 230s < 5min claim.
const DEEP_FETCH_BATCH_SIZE = 3;

const STAGE_CONCURRENCY = 6;
// Deep fetch uses lower concurrency — Jina has a global 429 risk above this
const DEEP_FETCH_CONCURRENCY = 3;

const MIN_DESCRIPTION_LENGTH = 100;
// Adzuna's search API only returns an excerpt. For this source, require a
// genuinely enriched employer-page description before QA/matching can run.
// Other sources keep the existing 100-character floor unchanged.
const ADZUNA_MIN_DESCRIPTION_LENGTH = 1500;

export function getDescriptionMinimumForStagedRow(row: { raw?: unknown }): number {
  let raw = row.raw;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const source = raw && typeof raw === "object"
    ? String((raw as Record<string, unknown>).source ?? "").toLowerCase()
    : "";
  return source === "adzuna" ? ADZUNA_MIN_DESCRIPTION_LENGTH : MIN_DESCRIPTION_LENGTH;
}

// Fresher-roles-only product policy: TalentOS serves entry-level/fresher candidates,
// so a posting requiring more than this many years of experience is rejected before
// it ever reaches the live jobs table. Matches the existing precedent used elsewhere
// in this codebase for the same policy (sql/neon_fixes/060_seed_avirup_resume_search_profiles.sql's
// candidate search-profile prompt: "Reject roles requiring more than 5 years of experience").
const EXPERIENCE_YEARS_MAX = 5;

// A plausibility ceiling, not a policy knob: no genuine "years of experience required"
// figure realistically exceeds this. Found live while building the companion existing-jobs
// audit (scripts/audit-experience-level-existing-jobs.mjs) — a real posting's "80+ years"
// referred to the EMPLOYER's company history ("Over the past 80+ years, Buehler has
// established..."), not a candidate requirement, and a naive max-of-all-numbers approach
// picked that over the posting's actual, much lower, real requirement. Deep Fetch's
// yearsExperience is a short AI-extracted phrase (not a whole document), so this exact
// failure mode is less likely here than in the full-text audit script, but the guard is
// cheap and correct either way.
const PLAUSIBLE_MAX_YEARS = 40;

// Deep Fetch's yearsExperience is a free-text string per DeepFetchResultV1 (e.g.
// "5+ years", "3-5 years", "at least 4 years") — extracts every number found and
// returns the highest PLAUSIBLE one, same strategy as scripts/openjobdata_common.py's
// extract_years_required(). A string with no stated (plausible) number returns null and
// is NOT treated as "exceeds the cap" — absence of a stated requirement isn't evidence it
// needs more experience than the cap.
function parseYearsExperience(raw: string): number | null {
  const matches = raw.match(/\d{1,2}/g);
  if (!matches) return null;
  const numbers = matches.map((m) => parseInt(m, 10)).filter((n) => Number.isFinite(n) && n <= PLAUSIBLE_MAX_YEARS);
  return numbers.length > 0 ? Math.max(...numbers) : null;
}

/**
 * A posting the job_pool or public-sector inflow already matched to a field the team places
 * people in. The QA Bouncer only knows the OSP/fiber/GIS/CAD fields, so it
 * would drop these (and their dedup signature would keep them out for good).
 * Returns the match reason, or null for every other row.
 */
export function prematchedReason(row: { raw?: unknown }): string | null {
  let raw = row.raw;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const source = typeof record.source === "string" ? record.source : "";
  const matchedAtSource = source === "job_pool" || source.startsWith("publicsector-");
  if (!matchedAtSource || record.prematched !== true) return null;
  return `Pre-matched: ${String(record.match_reason ?? "field match")}`;
}

/**
 * Concurrency-limited parallel executor.
 * Runs tasks in rolling windows of `concurrency` so we never issue more than
 * `concurrency` simultaneous calls while still finishing a batch faster than
 * a pure sequential approach.
 */
async function runConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  async function worker(): Promise<void> {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Rates the CEO Orchestrator step uses to decide whether a run's QA/Deep
 * Fetch drop rate is bad enough to bother an AI config-tuning pass over.
 *
 * These used to be computed from run.kept_count/researched_count — counters
 * accumulated via many small +=N updates across a long-running run's many
 * small dispatch batches, which do not reliably reconcile with row-level
 * truth. Confirmed live on 2026-10-25: Adzuna runs routinely show
 * researched_count EXCEEDING kept_count (e.g. kept=7, researched=12),
 * making the old deepFetchFailureRate formula negative and unable to ever
 * cross its own 0.3 trigger threshold despite a real failure rate measured
 * the same day, from row data, at 66.5% — silently disabling this entire
 * self-tuning step for Adzuna. Computing both rates directly from
 * job_ceo_staging's stage column (the same source countByStage() already
 * feeds the run-detail UI from) removes that drift entirely. See "Adzuna
 * Job CEO Coverage and Description Recovery Plan" (2026-10-25), Phase 4.
 */
export function computeOrchestratorTriggerRates(
  stageRows: { stage: string; count: string }[]
): { qaDropRate: number; deepFetchFailureRate: number } {
  const stageCounts: Record<string, number> = {};
  for (const row of stageRows) stageCounts[row.stage] = parseInt(row.count, 10) || 0;

  const deepFetchAttempted =
    (stageCounts.no_description ?? 0) +
    (stageCounts.researched ?? 0) +
    (stageCounts.qa_passed ?? 0) +
    (stageCounts.qa_dropped ?? 0) +
    (stageCounts.matched ?? 0) +
    (stageCounts.logged ?? 0);
  const deepFetchFailureRate = deepFetchAttempted > 0 ? (stageCounts.no_description ?? 0) / deepFetchAttempted : 0;

  const qaAttempted =
    (stageCounts.qa_passed ?? 0) +
    (stageCounts.qa_dropped ?? 0) +
    (stageCounts.matched ?? 0) +
    (stageCounts.logged ?? 0);
  const qaDropRate = qaAttempted > 0 ? (stageCounts.qa_dropped ?? 0) / qaAttempted : 0;

  return { qaDropRate, deepFetchFailureRate };
}

function getRunnerFor(stage: string) {
  switch (stage) {
    case "qa": return runQaBouncer;
    case "deep_fetch": return runDeepFetch;
    case "matchmaking": return runMatchmaker;
    default: return null;
  }
}

function getAutomationIdFor(stage: string): JobCeoAgentId | null {
  switch (stage) {
    case "qa": return "job_ceo_qa";
    case "deep_fetch": return "job_ceo_deep_fetch";
    case "matchmaking": return "job_ceo_matchmaker";
    default: return null;
  }
}

function getSourceStageFor(runStatus: JobCeoRunStatus): string | null {
  switch (runStatus) {
    case "ingesting": return "ingested";
    case "qa": return "qa_passed";
    case "deep_fetch": return "researched";
    case "matchmaking": return "matched";
    default: return null;
  }
}

export async function callAgent(
  automationId: string,
  ctx: JobCeoAgentContext,
  fn: (provider: AiProvider) => Promise<unknown>
): Promise<{ result: unknown; providerName: string; aiKeyId: string | null; model: string | null }> {
  const agentConfig = await findAgentConfigByAutomationId(automationId);
  const defaults = JOB_CEO_CONFIG_DEFAULTS[automationId as keyof typeof JOB_CEO_CONFIG_DEFAULTS];
  const timeoutMs = agentConfig?.timeout_ms ?? defaults?.timeoutMs ?? 10000;

  return Promise.race([
    callWithUsageTracking(automationId, { workflowId: ctx.runId } as CallContext, fn),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Agent call timed out after ${timeoutMs}ms`)), timeoutMs)
    ),
  ]);
}

export interface StartRunInput {
  source?: string;
  triggerType?: string;
  startedBy?: string;
  scoutTerms?: unknown;
}

export async function startRun(input: StartRunInput): Promise<JobCeoRunRow> {
  const run = await createRun({
    source: input.source,
    triggerType: input.triggerType,
    startedBy: input.startedBy,
    scoutTerms: input.scoutTerms,
  });

  await logActivity({
    type: "job_ceo_run_started",
    description: `Job CEO run started (${input.triggerType ?? "manual"})`,
    entityType: "job_ceo_run",
    entityId: run.id,
  });

  return run;
}

export async function processQaBatch(runId: string): Promise<{ processed: number; kept: number }> {
  const batch = await claimNextStagedBatch(runId, "researched", BATCH_SIZE);
  if (batch.length === 0) return { processed: 0, kept: 0 };

  // Process items in parallel chunks. STAGE_CONCURRENCY caps concurrent AI calls.
  const results = await runConcurrent(batch, STAGE_CONCURRENCY, async (row) => {
    const prematched = prematchedReason(row);
    if (prematched) {
      await updateStaged(row.id, { stage: "qa_passed", qa_score: 80, qa_reason: prematched, claimed_at: null as any, claim_expires_at: null as any });
      return { processed: 1, kept: 1 };
    }

    const ctx: JobCeoAgentContext = {
      runId,
      previousOutputs: { stagedJob: row },
    };

    try {
      const result = await callAgent("job_ceo_qa", ctx, async (provider) => {
        var opts: AgentOptions = {
          temperature: JOB_CEO_CONFIG_DEFAULTS.job_ceo_qa.temperature,
          max_output_tokens: JOB_CEO_CONFIG_DEFAULTS.job_ceo_qa.maxOutputTokens,
          timeout_ms: 15000, // 15s — was 5s which caused too many AI timeout errors
        };
        return runQaBouncer(opts, provider, ctx);
      });
      var verdict = result.result as { keep: boolean; score: number; tier: string; reason: string };

      if (verdict.keep) {
        await updateStaged(row.id, { stage: "qa_passed", qa_score: verdict.score, qa_reason: verdict.reason, claimed_at: null as any, claim_expires_at: null as any });
        return { processed: 1, kept: 1 };
      } else {
        await updateStaged(row.id, { stage: "qa_dropped", qa_score: verdict.score, qa_reason: verdict.reason, claimed_at: null as any, claim_expires_at: null as any });
        return { processed: 1, kept: 0 };
      }
    } catch (err) {
      console.error(`[Job CEO] QA failed for staging row ${row.id}:`, (err as Error).message ?? String(err));
      await updateStaged(row.id, { stage: "error", last_error: (err as Error).message ?? "Unknown", claimed_at: null as any, claim_expires_at: null as any });
      return { processed: 0, kept: 0 };
    }
  });

  const processed = results.reduce((s, r) => s + r.processed, 0);
  const kept = results.reduce((s, r) => s + r.kept, 0);

  await bumpRunCounts(runId, { kept_count: kept });
  return { processed, kept };
}

export async function processDeepFetchBatch(runId: string): Promise<{ processed: number; researched: number; skipped: number }> {
  const batch = await claimNextStagedBatch(runId, "ingested", DEEP_FETCH_BATCH_SIZE);
  if (batch.length === 0) return { processed: 0, researched: 0, skipped: 0 };

  const results = await runConcurrent(batch, DEEP_FETCH_CONCURRENCY, async (row) => {
    const minimumDescriptionLength = getDescriptionMinimumForStagedRow(row);

    // A row with no source_url and no raw.apply_url fallback has nothing for
    // Deep Fetch to fetch at all (e.g. Adzuna's web-search-based employer-link
    // resolution came up empty). deepFetch.ts's own resolveFetchUrl() already
    // degrades gracefully for this case (returns the empty existing
    // description rather than throwing), which would otherwise land here with
    // the same generic "Description too short (0 chars...)" last_error used
    // for a page that WAS fetched but came up short — conflating two recovery
    // paths that need different fixes (a better link vs. better extraction).
    // Short-circuit with a distinct, honest reason instead. See "Adzuna Job
    // CEO Coverage and Description Recovery Plan" (2026-10-25), Phase 1.
    const rawApplyUrl = row.raw && typeof row.raw === "object" ? (row.raw as Record<string, unknown>).apply_url : null;
    const hasFetchableUrl = Boolean(row.source_url) || (typeof rawApplyUrl === "string" && rawApplyUrl.trim().length > 0);
    if (!hasFetchableUrl) {
      await updateStaged(row.id, {
        stage: "no_description",
        last_error: "No employer/ATS link found for this posting",
        claimed_at: null as any,
        claim_expires_at: null as any,
      });
      if (row.dedup_signature) await removeDedupSignature(row.dedup_signature).catch(function () {});
      return { processed: 1, researched: 0, skipped: 1 };
    }

    const ctx: JobCeoAgentContext = {
      runId,
      previousOutputs: { stagedJob: row },
    };

    try {
      const result = await callAgent("job_ceo_deep_fetch", ctx, async (provider) => {
        var opts: AgentOptions = {
          temperature: JOB_CEO_CONFIG_DEFAULTS.job_ceo_deep_fetch.temperature,
          max_output_tokens: JOB_CEO_CONFIG_DEFAULTS.job_ceo_deep_fetch.maxOutputTokens,
          // 45s — this bounds ONLY the AI extraction call itself (deepFetch.ts passes it to
          // provider.send({timeoutMs}), after the scrape has already fully completed) — it
          // was previously set to 150000 under the mistaken assumption that it also covered
          // the 3-layer scrape cascade, which actually runs earlier and unbounded by this
          // value, using its own internal timeouts (see fetchJobPage.ts). 45s is generous
          // for a flash-lite text-extraction call on already-cleaned text.
          timeout_ms: 45000,
        };
        return runDeepFetch(opts, provider, ctx);
      });
      var fetchResult = result.result as { descriptionText: string; requirements: Record<string, unknown> };
      var finalDesc = fetchResult.descriptionText || row.description_text || "";
      if (String(finalDesc).length < minimumDescriptionLength) {
        console.warn(`[Job CEO] Deep Fetch — description too short (${String(finalDesc).length} chars; need ${minimumDescriptionLength}) for "${row.title ?? "?"}" @ "${row.company ?? "?"}" — skipping`);
        await updateStaged(row.id, { stage: "no_description", description_text: finalDesc, last_error: "Description too short (" + String(finalDesc).length + " chars; need " + minimumDescriptionLength + ")", claimed_at: null as any, claim_expires_at: null as any });
        if (row.dedup_signature) await removeDedupSignature(row.dedup_signature).catch(function () {});
        return { processed: 1, researched: 0, skipped: 1 };
      }
      await updateStaged(row.id, {
        stage: "researched",
        description_text: finalDesc,
        requirements: fetchResult.requirements,
        claimed_at: null as any,
        claim_expires_at: null as any,
      });
      return { processed: 1, researched: 1, skipped: 0 };
    } catch (err) {
      var errMsg = (err as Error).message ?? String(err);
      console.error(`[Job CEO] Deep Fetch FAILED for "${row.title ?? "?"}" @ "${row.company ?? "?"}" (row=${row.id}): ${errMsg}`);
      console.error(`[Job CEO] Deep Fetch diagnostics — source_url=${row.source_url ?? "null"}, existing_desc_len=${String(row.description_text ?? "").length}, has_raw=${String(row.raw != null)}`);
      if (String(row.description_text ?? "").length < minimumDescriptionLength) {
        console.warn(`[Job CEO] Deep Fetch — no usable description for "${row.title ?? "?"}" @ "${row.company ?? "?"}" — marking as no_description`);
        await updateStaged(row.id, { stage: "no_description", description_text: row.description_text, last_error: errMsg, claimed_at: null as any, claim_expires_at: null as any });
        if (row.dedup_signature) await removeDedupSignature(row.dedup_signature).catch(function () {});
        return { processed: 1, researched: 0, skipped: 1 };
      }
      await updateStaged(row.id, { stage: "researched", description_text: row.description_text, claimed_at: null as any, claim_expires_at: null as any });
      return { processed: 1, researched: 1, skipped: 0 };
    }
  });

  const processed = results.reduce((s, r) => s + r.processed, 0);
  const researched = results.reduce((s, r) => s + r.researched, 0);
  const skipped = results.reduce((s, r) => s + (r.skipped ?? 0), 0);

  await bumpRunCounts(runId, { researched_count: researched, skipped_count: skipped });
  return { processed, researched, skipped };
}

export async function processMatchmakerBatch(runId: string): Promise<{ processed: number; matched: number; logged: number; skipped: number }> {
  const batch = await claimNextStagedBatch(runId, "qa_passed", BATCH_SIZE);
  if (batch.length === 0) return { processed: 0, matched: 0, logged: 0, skipped: 0 };
  const runMetadata = await findRunById(runId);
  // The real, live Job CEO automation never actually sets trigger_type to
  // "scheduled"/"schedule" (that was a naming assumption from when this gate
  // was written, not what the ingest route emits) - it uses "cron",
  // "recovery_retry", "job_agent_nightly", or "job_agent_import". This list
  // is every automated-discovery trigger type; only "manual" (an admin
  // forcing a one-off run) is excluded, matching this gate's own stated
  // purpose below.
  const AUTOMATED_TRIGGER_TYPES = ["cron", "recovery_retry", "job_agent_nightly", "job_agent_import", "scheduled", "schedule"];
  const isScheduledRun = AUTOMATED_TRIGGER_TYPES.includes(String(runMetadata?.trigger_type ?? "").toLowerCase());

  // The Matchmaker agent is also the manual control for candidate assignment.
  // When it is disabled in the AI Control Centre, keep ingesting/logging jobs but
  // do not load candidates, call an AI model, store outreach drafts, or create
  // candidate-match activity. A config-read failure fails closed for assignment
  // safety; a missing config preserves the historical enabled default.
  let candidateMatchingEnabled = true;
  try {
    const matchmakerConfig = await findAgentConfigByAutomationId("job_ceo_matchmaker");
    candidateMatchingEnabled = matchmakerConfig?.is_active !== false;
  } catch (err) {
    candidateMatchingEnabled = false;
    console.error("[Job CEO] Matchmaker config could not be read; candidate matching disabled for safety:", (err as Error).message ?? String(err));
  }

  // Hoist shared reads to the top so they execute ONCE before parallelising
  // the batch. The duplicate check itself is no longer one of these shared
  // reads - each job is checked individually, by apply-link fingerprint,
  // via createJob()'s embedded guard below (see jobDuplicateGuard.ts). The
  // previous approach here read every existing job's title/company into two
  // independent Sets and checked isDuplicate = titles.has(x) && companies.has(y)
  // - which finds "some job shares this title AND some possibly-different
  // job shares this company," not "the same job has both." It also never
  // checked a URL at all, so a real duplicate posting (same apply link,
  // different wording) sailed straight through undetected.
  const candidates = candidateMatchingEnabled ? await loadCandidateSummaries(50) : [];

  // Run matchmaking in parallel — each item is an independent AI call.
  const results = await runConcurrent(batch, STAGE_CONCURRENCY, async (row) => {
    const ctx: JobCeoAgentContext = {
      runId,
      previousOutputs: {
        stagedJob: row,
        candidateSummaries: candidates,
        deepFetchResult: row.requirements ? { requirements: row.requirements } : null,
      },
    };

    try {
      const title = row.title ?? "";
      const company = row.company ?? "";

      // Deep Fetch's single AI call already extracts yearsExperience from the
      // description (schema-validated) and stores it on the staging row - reuse it
      // here as a reject gate instead of discarding it (it previously never reached
      // jobRow/createJob() at all). Checked before the Matchmaker call so a job that
      // fails this gate also never pays for that AI call. yearsExperience is a free-text
      // string per DeepFetchResultV1 (e.g. "5+ years", "3-5 years"), not a number -
      // parseYearsExperience() extracts the highest stated figure, same approach as
      // scripts/openjobdata_common.py's extract_years_required().
      const yearsExperienceRaw = row.requirements && typeof row.requirements === "object"
        ? (row.requirements as Record<string, unknown>).yearsExperience
        : undefined;
      const yearsExperience = typeof yearsExperienceRaw === "string" ? parseYearsExperience(yearsExperienceRaw) : null;
      if (yearsExperience !== null && yearsExperience > EXPERIENCE_YEARS_MAX) {
        const reason = `Experience requirement (${yearsExperience} yrs, from "${yearsExperienceRaw}") exceeds fresher-role policy (max ${EXPERIENCE_YEARS_MAX})`;
        console.log(`[Job CEO] Dropping "${title}" @ "${company}" — ${reason}`);
        await updateStaged(row.id, { stage: "qa_dropped", qa_reason: reason, claimed_at: null as any, claim_expires_at: null as any });
        return { processed: 1, matched: 0, logged: 0, skipped: 1 };
      }

      // The Matchmaker prompt only knows the OSP/fiber/GIS/CAD fields, so a
      // pre-matched posting from the job pool does not pay for that AI call.
      const matchResult = candidateMatchingEnabled && !prematchedReason(row)
        ? (await callAgent("job_ceo_matchmaker", ctx, async (provider) => {
            var opts: AgentOptions = {
              temperature: JOB_CEO_CONFIG_DEFAULTS.job_ceo_matchmaker.temperature,
              max_output_tokens: 4096,
              timeout_ms: 8000,
            };
            return runMatchmaker(opts, provider, ctx);
          })).result as { matches: { candidateId: string; score: number; reasons: string[]; outreachDraft: string }[] }
        : { matches: [] };
      const highMatches = matchResult.matches.filter((m) => m.score >= 90);

      let parsedRaw: Record<string, any> = {};
      if (row.raw && typeof row.raw === "object") parsedRaw = row.raw;
      if (typeof row.raw === "string") { try { parsedRaw = JSON.parse(row.raw); } catch (e) {} }

      const jobRow: Record<string, unknown> = {
        title: row.title,
        company: row.company,
        location: row.location,
        source: parsedRaw.source ?? "openjobdata",
        source_url: row.source_url,
        description_text: row.description_text,
        raw_source_payload: row.raw ?? null,
        external_job_id: row.external_job_id,
        is_active: true,
        salary_min: parsedRaw.salary_min ?? null,
        salary_max: parsedRaw.salary_max ?? null,
        salary_range: parsedRaw.salary_range ?? null,
        employment_type: parsedRaw.employment_type ?? null,
        seniority_level: parsedRaw.seniority_level ?? null,
        posted_at: parsedRaw.posted_at ?? null,
        apply_url: parsedRaw.apply_url ?? null,
        company_website: parsedRaw.company_website ?? null,
        notes: parsedRaw.notes ?? null,
      };

      // The apply-link duplicate check now lives inside createJob() itself
      // (jobDuplicateGuard.ts) - this is the authoritative gate for every
      // Job CEO-sourced job, whether it arrived via OpenJobData or the
      // Apify-bridged path, since both converge here.
      const outcome = await createJob(jobRow);

      if (outcome.status === "created") {
        const created = outcome.job;
        if (isScheduledRun) {
          // This separate provenance ledger is the allowlist for scheduled
          // candidate matching. Manual, extension, and CSV creation paths do
          // not write here and therefore cannot enter that workflow.
          try {
            await query(
              `INSERT INTO scheduled_job_ingestion_events (job_id, source, source_run_id)
               VALUES ($1, $2, $3) ON CONFLICT (job_id) DO NOTHING`,
              [created.id, String(parsedRaw.source ?? runMetadata?.source ?? "unknown").toLowerCase(), runId],
            );
          } catch (error) {
            // The migration is installed separately from the application
            // deploy. Keep Job CEO's existing ingestion healthy until then;
            // jobs will enter this allowlist once the migration is present.
            console.warn("[Job CEO] Scheduled-job provenance table is unavailable; skipped candidate-logging enrollment:", error instanceof Error ? error.message : String(error));
          }
        }
        await syncCompanyDirectoryFromJobs([created]);

        for (const m of highMatches) {
          await logActivity({
            type: "job_ceo_match",
            description: `CEO Matchmaker: ${title} at ${company} matched candidate ${m.candidateId} (score ${m.score}). Outreach draft stored.`,
            entityType: "job_ceo_staging",
            entityId: row.id,
            metadata: {
              jobId: created.id,
              candidateId: m.candidateId,
              score: m.score,
              outreachDraft: m.outreachDraft,
            },
          });
        }

        await updateStaged(row.id, {
          stage: "logged",
          logged_job_id: created.id,
          match_results: matchResult,
          claimed_at: null as any,
          claim_expires_at: null as any,
        });
        return { processed: 1, matched: matchResult.matches.length, logged: 1, skipped: 0 };
      } else {
        await updateStaged(row.id, {
          stage: "logged",
          match_results: { ...matchResult, duplicate: true, matchedJobId: outcome.existing.id },
          claimed_at: null as any,
          claim_expires_at: null as any,
        });
        return {
          processed: 1, matched: matchResult.matches.length, logged: 0, skipped: 1,
          duplicate: { title, company, applyUrl: (jobRow.apply_url as string | null) ?? null, existing: outcome.existing },
        };
      }
    } catch (err) {
      console.error(`[Job CEO] Matchmaker failed for staging row ${row.id}:`, (err as Error).message ?? String(err));
      await updateStaged(row.id, { stage: "error", last_error: (err as Error).message ?? "Unknown", claimed_at: null as any, claim_expires_at: null as any });
      return { processed: 0, matched: 0, logged: 0, skipped: 0 };
    }
  });

  const processed = results.reduce((s, r) => s + r.processed, 0);
  const matched = results.reduce((s, r) => s + r.matched, 0);
  const logged = results.reduce((s, r) => s + r.logged, 0);
  const skipped = results.reduce((s, r) => s + (r.skipped || 0), 0);

  await bumpRunCounts(runId, { matched_count: matched, logged_count: logged, skipped_count: skipped });

  const duplicates = results.map((r) => r.duplicate).filter((d): d is NonNullable<typeof d> => !!d);
  if (duplicates.length > 0) {
    await notifyBatchDuplicateSummary({
      runLabel: `Job CEO run ${runId}`,
      runLink: `/job-ceo/runs/${runId}`,
      totalCandidates: results.length,
      duplicates: duplicates.map((d) => ({
        attemptedTitle: d.title, attemptedCompany: d.company, attemptedApplyUrl: d.applyUrl, existing: d.existing,
      })),
    }).catch((err) => console.error("[Job CEO] Duplicate summary notification failed:", err));
  }

  return { processed, matched, logged, skipped };
}

export interface DispatchResult {
  dispatched: boolean;
  runId: string | null;
  stage: string | null;
  count: number;
  needsDispatch: boolean;
  message?: string;
}

export async function dispatchNextJobCeoWork(runId?: string): Promise<DispatchResult> {
  const run = runId ? await findRunById(runId) : await findEarliestActiveRun();
  if (!run) {
    return { dispatched: false, runId: runId ?? null, stage: null, count: 0, needsDispatch: false };
  }

  // A scoped dispatcher must never fall through to another run when its target
  // is already terminal. The unscoped dispatcher keeps its historical behavior.
  if (!["ingesting", "qa", "deep_fetch", "matchmaking"].includes(run.status)) {
    return { dispatched: false, runId: run.id, stage: run.status, count: 0, needsDispatch: false };
  }

  const currentStatus = run.status;
  const stage = getSourceStageFor(currentStatus);
  const nextStatus = currentStatus === "ingesting" ? "qa" :
                     currentStatus === "qa" ? "deep_fetch" :
                     currentStatus === "deep_fetch" ? "matchmaking" : "completed";

  if (currentStatus === "ingesting") {
    var tsStart = Date.now();
    const result = await processDeepFetchBatch(run.id);
    var tsMs = Date.now() - tsStart;
    if (result.processed > 0) console.log(`[Job CEO] Deep Fetch batch: ${result.processed} processed, ${result.researched} researched, ${(result as any).skipped ?? 0} skipped in ${tsMs}ms`);
    const hasMore = (await countStagedByStage(run.id)).find((c) => c.stage === "ingested");
    const rowsExist = hasMore && Number(hasMore.count) > 0;

    let transitioned = false;
    if (!rowsExist) {
      await updateRunStatus(run.id, "qa", { last_error: undefined });
      transitioned = true;
    }

    // Only signal more work if we actually did something or transitioned.
    // If rows exist but processed === 0, another concurrent worker holds the
    // claim locks — returning needsDispatch: true here causes an infinite loop.
    const needsMore = result.processed > 0 || transitioned;

    return {
      dispatched: result.processed > 0 || transitioned,
      runId: run.id,
      stage: "qa",
      count: result.processed,
      needsDispatch: needsMore,
    };
  }

  if (currentStatus === "qa") {
    var tsStart = Date.now();
    const result = await processQaBatch(run.id);
    var tsMs = Date.now() - tsStart;
    if (result.processed > 0) console.log(`[Job CEO] QA batch: ${result.processed} processed, ${result.kept} kept in ${tsMs}ms`);
    const hasMore = (await countStagedByStage(run.id)).find((c) => c.stage === "researched");
    const rowsExist = hasMore && Number(hasMore.count) > 0;

    let transitioned = false;
    if (!rowsExist) {
      await updateRunStatus(run.id, "deep_fetch", { last_error: undefined });
      transitioned = true;
    }

    // Only signal more work if we actually did something or transitioned.
    const needsMore = result.processed > 0 || transitioned;

    return {
      dispatched: result.processed > 0 || transitioned,
      runId: run.id,
      stage: "deep_fetch",
      count: result.processed,
      needsDispatch: needsMore,
    };
  }

  if (currentStatus === "deep_fetch") {
    var tsStart = Date.now();
    const result = await processMatchmakerBatch(run.id);
    var tsMs = Date.now() - tsStart;
    if (result.processed > 0) console.log(`[Job CEO] Matchmaker batch: ${result.processed} processed, ${result.matched} matched, ${result.logged} logged in ${tsMs}ms`);
    const hasMore = (await countStagedByStage(run.id)).find((c) => c.stage === "qa_passed");
    const rowsExist = hasMore && Number(hasMore.count) > 0;

    let transitioned = false;
    if (!rowsExist) {
      await updateRunStatus(run.id, "matchmaking", { last_error: undefined });
      transitioned = true;
    }

    // Only signal more work if we actually did something or transitioned.
    const needsMore = result.processed > 0 || transitioned;

    return {
      dispatched: result.processed > 0 || transitioned,
      runId: run.id,
      stage: "matchmaking",
      count: result.processed,
      needsDispatch: needsMore,
    };
  }

  if (currentStatus === "matchmaking") {
    // --- CEO Orchestrator Phase ---
    // If enough jobs were processed, let the Orchestrator analyze the drop rates and propose config changes.
    if (run.ingested_count >= 10) {
      // See computeOrchestratorTriggerRates's own doc comment for why these
      // are no longer derived from run.kept_count/researched_count.
      const stageRows = await countStagedByStage(run.id);
      const { qaDropRate, deepFetchFailureRate } = computeOrchestratorTriggerRates(stageRows);

      // Ensure we have a high enough failure rate to bother the AI (e.g., > 60% QA drop or > 30% deep fetch failure)
      if (qaDropRate > 0.6 || deepFetchFailureRate > 0.3) {
        try {
          const qaConfig = await findAgentConfigByAutomationId("job_ceo_qa");
          const fetchConfig = await findAgentConfigByAutomationId("job_ceo_deep_fetch");

          const ctx: JobCeoAgentContext = {
            runId: run.id,
            previousOutputs: {
              runContext: {
                ingestedCount: run.ingested_count,
                keptCount: run.kept_count,
                researchedCount: run.researched_count,
                qaDropRate,
                deepFetchFailureRate,
              },
              agentConfigsSnapshot: {
                job_ceo_qa: qaConfig?.system_prompt ?? "Default Bouncer prompt",
                job_ceo_deep_fetch: "Default Deep Fetch config"
              }
            }
          };

          const config = await findAgentConfigByAutomationId("job_ceo_orchestrator");
          const { result } = await callAgent("job_ceo_orchestrator", ctx, async (provider) => {
            return runCeoOrchestrator(
              { system_prompt: config?.system_prompt ?? undefined, max_output_tokens: config?.max_output_tokens ?? 500 },
              provider,
              ctx
            );
          });
          
          const plan = result as any;
          if (plan.proposals && plan.proposals.length > 0) {
            await persistCeoProposals(run.id, plan.proposals.map((p: any) => ({
              targetAutomationId: p.target_automation_id,
              proposedChanges: p.proposed_changes,
              rationale: p.rationale,
            })));
          }
        } catch (err) {
          console.error("[Job CEO] Orchestrator failed:", err);
        }
      }
    }
    // -----------------------------

    await updateRunStatus(run.id, "completed", { last_error: undefined });

    await logActivity({
      type: "job_ceo_run_completed",
      description: `Job CEO run completed: ${run.ingested_count} ingested, ${run.kept_count} kept, ${run.researched_count} researched, ${run.matched_count} matched, ${run.logged_count} logged`,
      entityType: "job_ceo_run",
      entityId: run.id,
    });

    // needsDispatch: false — no more work to do; run is fully complete.
    return { dispatched: true, runId: run.id, stage: "completed", count: 1, needsDispatch: false };
  }

  return { dispatched: false, runId: null, stage: null, count: 0, needsDispatch: false };
}

export async function dispatchAndChain(runId?: string): Promise<DispatchResult> {
  const result = await dispatchNextJobCeoWork(runId);
  var totalProcessed = result.count;

  if (result.needsDispatch) {
    if (process.env.NODE_ENV === "development") {
      var r = result;
      var iteration = 0;
      var chainStart = Date.now();
      var lastStage = r.stage;
      var lastLog = Date.now();
      const MAX_ITERATIONS = 10000;

      console.log(`[Job CEO] Dev chain started — stage=${r.stage}, runId=${r.runId}`);
      while (r.needsDispatch && iteration < MAX_ITERATIONS) {
        iteration++;
        var stageStart = Date.now();
        r = await dispatchNextJobCeoWork(runId);
        totalProcessed += r.count;
        var stageMs = Date.now() - stageStart;

        if (r.stage !== lastStage) {
          console.log(`[Job CEO] Stage ${lastStage} → ${r.stage} completed in ${((Date.now() - lastLog) / 1000).toFixed(1)}s (${totalProcessed} items processed, ${iteration} iterations)`);
          lastStage = r.stage;
          lastLog = Date.now();
        } else if (r.count > 0 && stageMs > 5000) {
          console.log(`[Job CEO] Slow batch at ${r.stage}: ${stageMs}ms, ${r.count} items (iteration ${iteration})`);
        }
      }

      if (iteration >= MAX_ITERATIONS) {
        console.error(`[Job CEO] CRITICAL: Dev chain reached ${MAX_ITERATIONS} iterations — forcing exit. This indicates a dispatch loop bug.`);
      }

      var totalSec = ((Date.now() - chainStart) / 1000).toFixed(1);
      console.log(`[Job CEO] Dev chain DONE — ${totalSec}s, ${totalProcessed} items, ${iteration} iterations, final stage=${r.stage}`);
    } else {
      const baseUrl = process.env.TALENTOS_BASE_URL || "https://talent.skarion.com";
      const cronSecret = process.env.CRON_SECRET;
      const dispatchUrl = new URL(`${baseUrl}/api/job-ceo/dispatch`);
      if (runId) dispatchUrl.searchParams.set("runId", runId);
      await backgroundDispatch(
        fetch(dispatchUrl.toString(), {
          method: "POST",
          headers: cronSecret ? { Authorization: `Bearer ${cronSecret}` } : undefined
        }).catch((err) =>
          console.error("[Job CEO] Dispatch chain self-fetch failed:", err)
        )
      );
    }
  }

  return result;
}

export async function persistCeoProposals(runId: string, proposals: { targetAutomationId: string; proposedChanges: Record<string, unknown>; rationale: string }[]): Promise<void> {
  for (const p of proposals) {
    await supersedePendingFor(p.targetAutomationId);
    await createProposal({
      targetAutomationId: p.targetAutomationId,
      proposedChanges: p.proposedChanges,
      rationale: p.rationale,
      createdBy: "job_ceo",
    });

    await logActivity({
      type: "job_ceo_proposal",
      description: `CEO proposed config change for ${p.targetAutomationId}: ${p.rationale}`,
      entityType: "agent_config_proposal",
      metadata: { targetAutomationId: p.targetAutomationId, proposedChanges: p.proposedChanges },
    });
  }

  if (proposals.length > 0) {
    await updateRunStatus(runId, runId ? (await findRunById(runId))?.status ?? "ingesting" : "ingesting", {
      plan_notes: `Proposed ${proposals.length} agent config changes. See agent_config_proposals.`,
    });
  }
}
