import { randomUUID } from "crypto";
import { isSafeExternalUrl, fetchJobPageText } from "@/lib/ai/job-agents/fetchJobPage";
import { query, queryOne } from "@/server/db/neon";
import type { AiProvider as DbAiProvider } from "@/server/repositories/aiKeyRepository";
import { SCHEDULED_MATCH_POLICY_VERSION, SCHEDULED_MATCH_MIN_SCORE, scheduledJobQualityReasons, scheduledSuggestionQuality, reviewCautions, type ScheduledMatchQuality } from "@/lib/scheduledMatchQuality";
import {
  scoreStage1, scoreStage2, SCHEDULED_LOGGING_AUTOMATION_ID,
  type CandidatePriority, type ScoringCandidate, type ScoringResume, type ScoringJob,
} from "@/server/services/candidateJobScoring";
import { prefilterReason, rolesOf } from "@/lib/matchPrefilter";

// Re-exported for existing test coverage and any other callers that still
// import these from here rather than the shared scoring module directly.
export { provesCitizenshipOf, checkStructuredEligibility, parseEligibilityResponse } from "@/server/services/candidateJobScoring";

import {
  CHUNK_BUDGET_MS, AI_CHECK_BUDGET_MS, CHUNK_FLUSH_MARGIN_MS, MAX_RECOVERIES, ScheduledLoggingLeaseLost, claimLoggingRun, requestLoggingRun,
  checkpointLoggingRun, leasedWrites, leasePredicate, type LoggingRun,
} from "./scheduledLoggingExecution";

type RunTrigger = "scheduled" | "manual" | "preview";

interface LoggingConfig {
  is_enabled: boolean;
  ai_provider: DbAiProvider | null;
  ai_model: string | null;
  ai_base_url: string | null;
  ai_encrypted_api_key: string | null;
  // Stage-1 noise floor (0-100, default 30) - not a fit-quality pass bar.
  // See migration 132.
  match_threshold: number;
  ai_match_threshold: number;
  jobs_per_run: number;
  ai_calls_per_run: number;
  // Max items queued for human review per run (migration 132 repurposed
  // this from "max applications created" now that approval, not this
  // service, creates applications).
  max_applications_per_run: number;
  job_freshness_days: number;
  custom_prompt: string;
  include_inactive_candidates: boolean;
  assigned_by_user_id: string | null;
  application_owner_user_id: string | null;
}

interface CandidateRow extends ScoringCandidate {
  status: string;
  pipeline_stage: string | null;
}

interface ResumeRow extends ScoringResume {}

interface IngestedJob {
  event_id: string;
  job_id: string;
  source: string;
  ingested_at: string;
  title: string;
  company: string | null;
  location: string | null;
  source_url: string | null;
  apply_url: string | null;
  description_text: string | null;
  raw_description: string | null;
  posted_at: string | null;
  seniority_level: string | null;
  job_category: string | null;
  is_active: boolean;
  requires_citizenship: boolean;
  citizenship_countries: string[] | null;
  export_control_restricted: boolean;
  eligibility_restriction_evidence: string | null;
}

interface DecisionInput {
  job: IngestedJob; candidateId: string; resumeId?: string | null;
  deterministicScore?: number | null; score?: number | null; priority: CandidatePriority;
  status: string; reason: string; provider?: string | null; model?: string | null;
  inputTokens?: number; outputTokens?: number;
  matchQuality?: ScheduledMatchQuality;
}
function decisionStatement(run: LoggingRun, input: DecisionInput) {
  const lease = leasePredicate(run, 16);
  return {
    text: `INSERT INTO scheduled_candidate_logging_decisions
      (run_id,ingestion_event_id,job_id,candidate_id,base_resume_id,deterministic_score,match_score,
       priority,status,reason,provider,model,input_tokens,output_tokens,match_quality)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb WHERE ${lease.text}
      ON CONFLICT (ingestion_event_id,candidate_id) DO UPDATE SET
        run_id=EXCLUDED.run_id,base_resume_id=EXCLUDED.base_resume_id,deterministic_score=EXCLUDED.deterministic_score,
        match_score=EXCLUDED.match_score,priority=EXCLUDED.priority,status=EXCLUDED.status,reason=EXCLUDED.reason,
        provider=EXCLUDED.provider,model=EXCLUDED.model,input_tokens=EXCLUDED.input_tokens,output_tokens=EXCLUDED.output_tokens,
        match_quality=EXCLUDED.match_quality,updated_at=NOW()
      RETURNING id`,
    values: [run.id,input.job.event_id,input.job.job_id,input.candidateId,input.resumeId ?? null,
      input.deterministicScore ?? null,input.score ?? null,input.priority,input.status,input.reason.slice(0,2000),
      input.provider ?? null,input.model ?? null,input.inputTokens ?? 0,input.outputTokens ?? 0,JSON.stringify(input.matchQuality ?? null),...lease.values],
  };
}
async function saveDecision(run: LoggingRun, input: DecisionInput) {
  await leasedWrites(run, [decisionStatement(run, input)]);
}
async function saveReviewPair(run: LoggingRun, input: DecisionInput, review: {
  alternateResumes: { resumeId: string; resumeName: string | null; score: number }[];
  aiStatus: "scored" | "failed"; aiTier: string | null; aiScore: number | null;
  aiReason: string | null; aiFailureReason: string | null; hardGates: string[];
  assignedBy: string; assignedTo: string;
}): Promise<boolean> {
  const lease = leasePredicate(run, 18);
  const results = await leasedWrites(run, [decisionStatement(run, input), {
    text: `INSERT INTO candidate_job_review_queue
      (source,candidate_id,job_id,base_resume_id,alternate_resumes,ats_score,ai_status,ai_tier,ai_score,
       ai_reason,ai_failure_reason,hard_gates,priority,assigned_by_user_id,assigned_to_user_id,source_decision_id,match_quality)
      SELECT 'scheduled_logging',$1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,d.id,$17::jsonb
      FROM scheduled_candidate_logging_decisions d WHERE d.ingestion_event_id=$15 AND d.candidate_id=$1 AND d.run_id=$16
        AND ${lease.text}
        AND NOT EXISTS (SELECT 1 FROM candidate_job_review_queue WHERE candidate_id=$1 AND job_id=$2)
        AND NOT EXISTS (SELECT 1 FROM applications WHERE candidate_id=$1 AND job_id=$2)
      ON CONFLICT (candidate_id,job_id) DO NOTHING RETURNING id`,
    values: [input.candidateId,input.job.job_id,input.resumeId,JSON.stringify(review.alternateResumes),input.deterministicScore,
      review.aiStatus,review.aiTier,review.aiScore,review.aiReason,review.aiFailureReason,JSON.stringify(review.hardGates),input.priority,
      review.assignedBy,review.assignedTo,input.job.event_id,run.id,JSON.stringify(input.matchQuality ?? null),...lease.values],
  }, {
    text: `UPDATE scheduled_candidate_logging_decisions d SET status='existing_application',
      reason='This job was claimed for review or application while AI scoring was in progress.',updated_at=NOW()
      WHERE d.ingestion_event_id=$1 AND d.candidate_id=$2 AND d.run_id=$3
        AND NOT EXISTS (SELECT 1 FROM candidate_job_review_queue WHERE source_decision_id=d.id)
        AND ${leasePredicate(run, 4).text}`,
    values: [input.job.event_id,input.candidateId,run.id,...leasePredicate(run,4).values],
  }]);
  return (results[1] as unknown[]).length > 0;
}
async function setEventState(run: LoggingRun, eventId: string, state: string) {
  const lease = leasePredicate(run, 3);
  const result = await leasedWrites(run, [{
    text: `UPDATE scheduled_job_ingestion_events SET processing_status=$2,updated_at=NOW(),last_error=NULL
      WHERE id=$1 AND ${lease.text} RETURNING id`, values: [eventId,state,...lease.values],
  }]);
  if (!(result[0] as unknown[]).length) throw new ScheduledLoggingLeaseLost();
}

export async function loadCandidates(): Promise<CandidateRow[]> {
  return query<CandidateRow>(
    `SELECT c.id, c.name, c.status, c.pipeline_stage, c.work_authorization, c.visa_status,
            c.preferred_locations,
            COALESCE(r.priority, 'default') AS priority,
            COALESCE(r.preferences, '{}'::jsonb) AS preferences,
            COALESCE(r.custom_requirements, '') AS custom_requirements,
            ARRAY(SELECT j.title || ': ' || left(q.review_note, 200) FROM candidate_job_review_queue q
                    JOIN jobs j ON j.id = q.job_id
                   WHERE q.candidate_id = c.id AND q.status = 'rejected' AND COALESCE(q.review_note, '') <> ''
                   ORDER BY q.reviewed_at DESC LIMIT 8) AS recent_rejections
       FROM candidates c
       LEFT JOIN scheduled_candidate_logging_candidate_rules r ON r.candidate_id = c.id
       WHERE c.status = 'active'
         AND c.pipeline_stage = 'applying'
         AND r.is_enabled = true
      ORDER BY CASE COALESCE(r.priority, 'default') WHEN 'high' THEN 0 WHEN 'default' THEN 1 ELSE 2 END,
                c.name, c.id`,
  );
}

export async function loadResumes(candidateIds: string[]): Promise<Map<string, ResumeRow[]>> {
  if (!candidateIds.length) return new Map();
  const rows = await query<ResumeRow>(
    `SELECT id, candidate_id, name, target_industry, target_roles, content, status
       FROM base_resumes WHERE candidate_id = ANY($1::uuid[]) AND status = 'approved'
       ORDER BY created_at DESC`,
    [candidateIds],
  );
  const byCandidate = new Map<string, ResumeRow[]>();
  for (const resume of rows) {
    const list = byCandidate.get(resume.candidate_id) ?? [];
    list.push(resume);
    byCandidate.set(resume.candidate_id, list);
  }
  return byCandidate;
}

export async function resolveDescription(job: IngestedJob): Promise<string> {
  let description = String(job.description_text ?? job.raw_description ?? "").trim();
  if (description.length < 800) {
    const url = [job.source_url, job.apply_url].find((candidate) => candidate && isSafeExternalUrl(candidate));
    if (url) {
      try {
        const fetched = await fetchJobPageText(url);
        if (fetched && fetched.length > description.length) description = fetched;
      } catch (error) {
        console.warn(`[Scheduled candidate logging] Safe job page fetch failed for ${job.job_id}:`, error instanceof Error ? error.name : "fetch_error");
      }
    }
  }
  return description;
}

export function toScoringJob(job: IngestedJob): ScoringJob {
  return {
    job_id: job.job_id, title: job.title, company: job.company, location: job.location,
    seniority_level: job.seniority_level,
    freshnessReferenceDate: job.posted_at,
    requires_citizenship: job.requires_citizenship, citizenship_countries: job.citizenship_countries,
    export_control_restricted: job.export_control_restricted, eligibility_restriction_evidence: job.eligibility_restriction_evidence,
  };
}

export function loggingRunResult(run: LoggingRun) {
  return { runId:run.id,status:run.status,phase:run.config_snapshot.execution?.phase,
    jobsSeen:run.jobs_seen,candidatePairsScored:run.candidate_pairs_scored,queuedForReview:run.applications_created,
    skippedCount:run.skipped_count,failedCount:run.failed_count,aiCalls:run.ai_calls,
    inputTokens:run.input_tokens,outputTokens:run.output_tokens,pending:run.status === "running" || run.status === "partial" };
}

/** Durable acceptance only: never hold a UI/GitHub HTTP request open for the batch. */
export async function enqueueScheduledCandidateLogging(options: {
  triggerType: RunTrigger; actorUserId?: string | null; runKey?: string;
  limits?: Partial<Pick<LoggingConfig, "ai_calls_per_run" | "max_applications_per_run">>;
}) {
  const saved = await queryOne<LoggingConfig>("SELECT * FROM scheduled_candidate_logging_config WHERE id = true");
  if (!saved) throw new Error("Scheduled candidate-logging migration is not installed.");
  const config = { ...saved, ...options.limits };
  if (!config.is_enabled) return { skipped:true,reason:"Feature is disabled." };
  if (!config.assigned_by_user_id || !config.application_owner_user_id) throw new Error("Select the assigned-by member and application owner before running.");
  await claimLoggingRun(false); // Reconcile orphaned runs, without starting AI work.
  const run = await requestLoggingRun({
    runKey:options.runKey ?? `scheduled-candidate-logging:${options.triggerType}:${randomUUID()}`,
    triggerType:options.triggerType,actorUserId:options.actorUserId,jobsPerRun:config.jobs_per_run,
    snapshot:{ matchingPolicy:SCHEDULED_MATCH_POLICY_VERSION, threshold:config.match_threshold,minimumAiFitScore:SCHEDULED_MATCH_MIN_SCORE,
      jobsPerRun:config.jobs_per_run,aiCallsPerRun:config.ai_calls_per_run,maxQueuedPerRun:config.max_applications_per_run,
      jobFreshnessDays:config.job_freshness_days,provider:"opencode",model:SCHEDULED_LOGGING_AUTOMATION_ID,
      candidateEligibility:"active_applying",assignedByUserId:config.assigned_by_user_id,applicationOwnerUserId:config.application_owner_user_id,
      // Only execution settings; the retired dedicated provider/key fields are never copied.
      settings:{match_threshold:config.match_threshold,ai_match_threshold:config.ai_match_threshold,
        ai_calls_per_run:config.ai_calls_per_run,max_applications_per_run:config.max_applications_per_run,
        job_freshness_days:config.job_freshness_days,custom_prompt:config.custom_prompt,
        assigned_by_user_id:config.assigned_by_user_id,application_owner_user_id:config.application_owner_user_id},
    },
  });
  return loggingRunResult(run);
}

// A chunk lasts under a minute, so it never needs every remaining description.
const JOBS_PER_CHUNK = 50;

// Jobs are matched as they arrive: any tick with fresh jobs waiting starts a
// batch. The configured AI-check and review-item limits therefore cover a
// rolling day rather than one batch, so spend does not grow with the number of
// batches. A job that has failed this often is left for a person.
const MAX_EVENT_ATTEMPTS = 5;
const ARRIVAL_BUCKET_MS = 5 * 60_000;
// A provider outage fails every check. Pause instead of working through the
// jobs and marking them failed.
const PROVIDER_FAILURE_LIMIT = 3;
const PROVIDER_PAUSE_MS = 15 * 60_000;
// Skarion, 2026-12-27: up to 300 strong matches a day may go to review, with
// enough AI checks that the checks do not stop them first. These replace the
// saved per-run limits for matching on arrival.
export const DAILY_REVIEW_LIMIT = 300;
export const DAILY_AI_CHECKS = 5000;
// Decisions made before the matching rules last changed are made again while
// the job is still fresh.
export const MATCH_RULES_SINCE = "2026-12-27T23:20:00Z";
// Answers discarded over unverifiable quotes before this are asked for again:
// they are now kept, with those points marked unknown.
export const EVIDENCE_RULES_SINCE = "2026-12-28T02:55:00Z";
const DISCARDED_ANSWER = "Invalid scheduled match evidence";
// Near misses scored before the line-numbered prompt are asked about again.
export const PROMPT_RULES_SINCE = "2026-12-28T10:35:00Z";
const NEAR_MISS_SCORE = 50;
// When nearly every check fails, something is broken for all of them: stop
// spending, and try again an hour later.
const checksAreFailing = (calls: number, failed: number) => failed >= 20 && failed >= calls * 0.8;
const FINAL_STATUSES = ["existing_application","application_created","pending_review"];

export async function enqueueArrivalMatching(now = new Date()) {
  await query(
    `UPDATE scheduled_job_ingestion_events e SET processing_status='failed', attempts=0, updated_at=NOW()
       FROM jobs j, scheduled_candidate_logging_config c
      WHERE j.id=e.job_id AND c.id = true AND c.is_enabled AND e.processing_status='complete'
        AND e.updated_at < $1::timestamptz
        AND j.posted_at::date > (NOW() AT TIME ZONE 'UTC')::date - c.job_freshness_days`,
    [MATCH_RULES_SINCE],
  );
  await query(
    `UPDATE scheduled_job_ingestion_events e SET processing_status='failed', attempts=0, updated_at=NOW()
       FROM jobs j, scheduled_candidate_logging_config c
      WHERE j.id=e.job_id AND c.id = true AND c.is_enabled AND e.processing_status='complete'
        AND j.posted_at::date > (NOW() AT TIME ZONE 'UTC')::date - c.job_freshness_days
        AND EXISTS (SELECT 1 FROM scheduled_candidate_logging_decisions d WHERE d.ingestion_event_id=e.id
          AND d.status='below_threshold' AND ((d.reason LIKE $2 AND d.updated_at < $1::timestamptz)
            OR (d.provider IS NOT NULL AND d.match_score >= $3 AND d.updated_at < $4::timestamptz)))`,
    [EVIDENCE_RULES_SINCE, `${DISCARDED_ANSWER}%`, NEAR_MISS_SCORE, PROMPT_RULES_SINCE],
  );
  // An outage can use up a job's attempts. Give it another go later, while fresh.
  await query(
    `UPDATE scheduled_job_ingestion_events e SET attempts=0, updated_at=NOW()
       FROM jobs j, scheduled_candidate_logging_config c
      WHERE j.id=e.job_id AND c.id = true AND c.is_enabled AND e.processing_status IN ('pending','failed')
        AND e.attempts >= $1 AND e.updated_at < NOW() - INTERVAL '6 hours'
        AND j.posted_at::date > (NOW() AT TIME ZONE 'UTC')::date - c.job_freshness_days`,
    [MAX_EVENT_ATTEMPTS],
  );
  const recent = await queryOne<{ calls: number; failed: number }>(
    `SELECT COALESCE(SUM(ai_calls),0)::int AS calls, COALESCE(SUM(failed_count),0)::int AS failed
       FROM scheduled_candidate_logging_runs WHERE finished_at > NOW() - INTERVAL '1 hour'`,
  );
  if (recent && checksAreFailing(recent.calls, recent.failed)) return { skipped:true as const,reason:"AI checks are failing; trying again within an hour." };
  const state = await queryOne<{ is_enabled: boolean; waiting: boolean; ai_left: number; review_left: number }>(
    `SELECT c.is_enabled,
        EXISTS (SELECT 1 FROM scheduled_job_ingestion_events e JOIN jobs j ON j.id=e.job_id
          WHERE e.processing_status IN ('pending','failed') AND e.attempts < $1
            AND j.posted_at::date > (NOW() AT TIME ZONE 'UTC')::date - c.job_freshness_days) AS waiting,
        ($2::int - COALESCE(used.ai_calls, 0))::int AS ai_left,
        ($3::int - COALESCE(used.applications, 0))::int AS review_left
       FROM scheduled_candidate_logging_config c,
        (SELECT SUM(ai_calls - failed_count) AS ai_calls, SUM(applications_created) AS applications
           FROM scheduled_candidate_logging_runs WHERE started_at > NOW() - INTERVAL '24 hours') used
      WHERE c.id = true`,
    [MAX_EVENT_ATTEMPTS, DAILY_AI_CHECKS, DAILY_REVIEW_LIMIT],
  );
  if (!state?.is_enabled) return { skipped:true as const,reason:"Feature is disabled." };
  if (!state.waiting) return { skipped:true as const,reason:"No fresh job is waiting to be matched." };
  if (state.ai_left <= 0 || state.review_left <= 0) return { skipped:true as const,reason:"The daily AI-check or review-item limit is used up." };
  const bucket = new Date(Math.floor(now.getTime() / ARRIVAL_BUCKET_MS) * ARRIVAL_BUCKET_MS).toISOString().slice(0,16);
  return enqueueScheduledCandidateLogging({ triggerType:"scheduled", runKey:`scheduled-candidate-logging:arrival:${bucket}`,
    limits:{ ai_calls_per_run:state.ai_left, max_applications_per_run:state.review_left } });
}

// Why a finished run queued what it did, for the Worker log: counts by outcome
// and reason, and the roles queued. No candidate is named.
async function logRunOutcome(run: LoggingRun, config: LoggingConfig, candidateCount: number) {
  try {
    const reasons = await query(
      `SELECT status, left(regexp_replace(reason, '\\d+', 'N', 'g'), 220) AS reason, COUNT(*)::int AS pairs
         FROM scheduled_candidate_logging_decisions WHERE run_id=$1 GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12`, [run.id]);
    const queued = await query(
      `SELECT j.title, j.company, e.source, d.deterministic_score AS keyword_score, d.match_score
         FROM scheduled_candidate_logging_decisions d
         JOIN scheduled_job_ingestion_events e ON e.id=d.ingestion_event_id JOIN jobs j ON j.id=e.job_id
        WHERE d.run_id=$1 AND d.status='pending_review' ORDER BY d.match_score DESC LIMIT 8`, [run.id]);
    const scores = await query(
      `SELECT (match_score/10)*10 AS score_from, COUNT(*)::int AS pairs FROM scheduled_candidate_logging_decisions
        WHERE run_id=$1 AND match_score IS NOT NULL AND provider IS NOT NULL GROUP BY 1 ORDER BY 1 DESC`, [run.id]);
    const nearest = await query(
      `SELECT j.title, j.company, d.match_score, left(d.reason, 300) AS reason, d.model
         FROM scheduled_candidate_logging_decisions d JOIN jobs j ON j.id=d.job_id
        WHERE d.run_id=$1 AND d.status='below_threshold' AND d.provider IS NOT NULL
        ORDER BY d.match_score DESC NULLS LAST LIMIT 8`, [run.id]);
    console.log(`[matching scores] ${JSON.stringify({ runId: run.id, scores, nearest })}`);
    console.log(`[matching outcome] ${JSON.stringify({ runId: run.id, candidates: candidateCount,
      settings: { keywordFloor: config.match_threshold, freshnessDays: config.job_freshness_days,
        aiChecks: config.ai_calls_per_run, reviewItems: config.max_applications_per_run },
      jobs: run.jobs_seen, aiChecks: run.ai_calls, queued: run.applications_created, reasons, queuedExamples: queued })}`);
  } catch (error) {
    console.warn("[matching outcome] could not summarize the run:", error instanceof Error ? error.message : error);
  }
}

/** One bounded, fenced chunk. Cloudflare's minute tick continues the same run. */
export async function continueScheduledCandidateLogging() {
  const run = await claimLoggingRun();
  if (!run) return { skipped:true,reason:"No batch is ready, or another executor holds its lease." };
  const deadline = Date.now() + CHUNK_BUDGET_MS;
  const config = run.config_snapshot.settings as LoggingConfig;
  const state = run.config_snapshot.execution;
  let currentEventId: string | null = null;
  let retryAfterMs = 0;
  let capped = false;
  const beat = () => checkpointLoggingRun(run, state);
  // A chunk that stops part way through a job, or hits a provider failure, is
  // not a failed attempt at that job.
  const refundAttempt = async (eventId: string) => {
    const lease = leasePredicate(run, 2);
    await leasedWrites(run, [{
      text: `UPDATE scheduled_job_ingestion_events SET attempts=GREATEST(attempts-1,0) WHERE id=$1 AND ${lease.text}`,
      values: [eventId, ...lease.values],
    }]);
  };
  try {
    const liveConfig = await queryOne<{is_enabled:boolean}>("SELECT is_enabled FROM scheduled_candidate_logging_config WHERE id = true");
    if (!liveConfig?.is_enabled) {
      await checkpointLoggingRun(run,{...state,phase:"finished",leaseToken:null,leaseUntil:null},"partial","Feature was disabled; unprocessed jobs remain queued.");
      return loggingRunResult(run);
    }
    const jobs = await query<IngestedJob>(
      `SELECT e.id AS event_id,e.job_id,e.source,e.ingested_at,
        j.title,j.company,j.location,j.source_url,j.apply_url,j.description_text,j.raw_description,j.posted_at::text,
        j.seniority_level,j.job_category,j.is_active,j.requires_citizenship,j.citizenship_countries,
        j.export_control_restricted,j.eligibility_restriction_evidence
       FROM scheduled_job_ingestion_events e JOIN jobs j ON j.id=e.job_id
       WHERE e.id=ANY($1::uuid[]) AND NOT(e.id=ANY($2::uuid[]))
       ORDER BY array_position($1::uuid[], e.id) LIMIT ${JOBS_PER_CHUNK}`,[state.eventIds,state.completedEventIds]);
    const candidates = await loadCandidates();
    const resumesByCandidate = await loadResumes(candidates.map(candidate => candidate.id));
    jobsLoop: for (const job of jobs) {
      if (Date.now() >= deadline - 3_000 || checksAreFailing(run.ai_calls, run.failed_count)) break;
      if (run.ai_calls >= config.ai_calls_per_run || run.applications_created >= config.max_applications_per_run) { capped=true;break; }
      state.currentEventId=job.event_id;
      await beat();
      const lease=leasePredicate(run,2);
      const [claimed] = await leasedWrites(run,[{
        text:`UPDATE scheduled_job_ingestion_events SET processing_status='processing',attempts=attempts+1,updated_at=NOW()
          WHERE id=$1 AND (processing_status IN ('pending','failed') OR
            (processing_status='processing' AND updated_at<NOW()-INTERVAL '30 minutes')) AND ${lease.text} RETURNING id`,
        values:[job.event_id,...lease.values],
      }]);
      if (!(claimed as unknown[]).length) {state.completedEventIds.push(job.event_id);state.currentEventId=null;continue;}
      currentEventId=job.event_id;
      let aiFailed=false;
      let providerFailed=false;
      if (!state.startedEventIds.includes(job.event_id)) {state.startedEventIds.push(job.event_id);run.jobs_seen++;}
      await beat();
      if (!job.is_active) {run.skipped_count++;}
      else {
        const description=await resolveDescription(job);
        const scoringJob=toScoringJob(job);
        for (const candidate of candidates) {
          if (Date.now() >= deadline - 3_000) break jobsLoop;
          const resumes=(resumesByCandidate.get(candidate.id) ?? []).filter(resume => resume.status === "approved");
          const prior=await queryOne<{status:string;updated_at:string;run_id:string;reason:string|null;match_score:number|null;provider:string|null}>(`SELECT status,updated_at,run_id,reason,match_score,provider FROM scheduled_candidate_logging_decisions WHERE ingestion_event_id=$1 AND candidate_id=$2`,[job.event_id,candidate.id]);
          const discarded = prior?.status === "below_threshold" && !!prior.reason?.startsWith(DISCARDED_ANSWER)
            && new Date(prior.updated_at) < new Date(EVIDENCE_RULES_SINCE);
          const nearMiss = prior?.status === "below_threshold" && !!prior.provider && (prior.match_score ?? 0) >= NEAR_MISS_SCORE
            && new Date(prior.updated_at) < new Date(PROMPT_RULES_SINCE);
          if (prior && !discarded && !nearMiss && ["below_threshold","ineligible","existing_application","no_approved_resume","description_unavailable","application_created","pending_review"].includes(prior.status)
            && (FINAL_STATUSES.includes(prior.status) || new Date(prior.updated_at) >= new Date(MATCH_RULES_SINCE))) continue;
          // Already failed in this run: a later run retries it. Trying again here
          // would restart the job every chunk and never get past it.
          if (prior?.status === "ai_failed" && prior.run_id === run.id) {aiFailed=true;continue;}
          const common={job,candidateId:candidate.id,priority:candidate.priority};
          if (!resumes.length) {await saveDecision(run,{...common,status:"no_approved_resume",reason:"No approved base resume is available."});run.skipped_count++;await beat();continue;}
          const [application,review]=await Promise.all([
            queryOne("SELECT id FROM applications WHERE job_id=$1 AND candidate_id=$2 LIMIT 1",[job.job_id,candidate.id]),
            queryOne("SELECT id FROM candidate_job_review_queue WHERE job_id=$1 AND candidate_id=$2 LIMIT 1",[job.job_id,candidate.id]),
          ]);
          if (application || review) {await saveDecision(run,{...common,status:"existing_application",reason:"This job already has an application or a pending review item."});run.skipped_count++;await beat();continue;}
          const jobReasons=scheduledJobQualityReasons(job,description,config.job_freshness_days);
          if (![job.apply_url,job.source_url].some(url => url && isSafeExternalUrl(url))) jobReasons.push("No safe application or source link is available.");
          if (jobReasons.length) {await saveDecision(run,{...common,status:"ineligible",reason:jobReasons.join(" "),matchQuality:{policyVersion:SCHEDULED_MATCH_POLICY_VERSION,reasons:jobReasons}});run.skipped_count++;await beat();continue;}
          const stage1=scoreStage1(candidate,resumes,description,scoringJob,config.job_freshness_days,true);
          const decision={...common,resumeId:stage1.bestResume?.id,deterministicScore:stage1.bestScore};
          if (stage1.hardGates.length) {
            await saveDecision(run,{...decision,status:"ineligible",reason:stage1.hardGates.join(" "),matchQuality:{policyVersion:SCHEDULED_MATCH_POLICY_VERSION,reasons:stage1.hardGates}});
            run.skipped_count++;await beat();continue;
          }
          if (!stage1.bestResume || stage1.bestScore<config.match_threshold) {
            await saveDecision(run,{...decision,score:stage1.bestScore,status:"below_threshold",reason:`Keyword/ATS score ${stage1.bestScore} is below the ${config.match_threshold}% Stage 1 floor.`});
            run.skipped_count++;await beat();continue;
          }
          const misfit=prefilterReason({title:job.title,description,roles:rolesOf(candidate.preferences,resumes),
            resumes:resumes.map(resume => typeof resume.content === "string" ? resume.content : JSON.stringify(resume.content))});
          if (misfit) {
            await saveDecision(run,{...decision,status:"below_threshold",reason:`Skipped before the AI check: ${misfit}`});
            run.skipped_count++;await beat();continue;
          }
          if (run.ai_calls>=config.ai_calls_per_run || run.applications_created>=config.max_applications_per_run) {capped=true;break jobsLoop;}
          // Yield before starting paid work unless the full check window and
          // its persistence margin fit. A short remaining chunk must not
          // manufacture provider timeouts or cool a genuinely healthy key.
          if (Date.now()+AI_CHECK_BUDGET_MS+CHUNK_FLUSH_MARGIN_MS>=deadline) break jobsLoop;
          // Reserve before spending: a terminated chunk cannot reset the per-run AI budget.
          run.ai_calls++;run.candidate_pairs_scored++;await beat();
          const stage2=await scoreStage2({customPrompt:config.custom_prompt,job:scoringJob,candidate,resume:stage1.bestResume,
            description,approvedResumes:resumes,deterministicScore:stage1.bestScore,runId:run.id,promptVersion:"lines",
            scheduledExecution:{deadlineAt:Math.min(deadline-CHUNK_FLUSH_MARGIN_MS,Date.now()+AI_CHECK_BUDGET_MS)},
          });
          await beat(); // Verify the lease again before any result can change a decision.
          // The model answered but its evidence did not hold up. Asking again at
          // temperature 0 gets the same answer, so this pair is decided.
          if (stage2.status==="failed" && !stage2.retryAfterMs && /invalid scheduled match evidence/i.test(stage2.failureReason)) {
            state.providerFailures=0;
            console.warn(`[matching evidence rejected] ${stage2.failureReason.slice(0, 200)}`);
            await saveDecision(run,{...decision,status:"below_threshold",reason:stage2.failureReason,provider:stage2.provider,model:stage2.model});
            run.skipped_count++;await beat();continue;
          }
          if (stage2.status==="failed") {
            run.failed_count++; aiFailed=true; providerFailed=true;
            state.providerFailures=(state.providerFailures ?? 0)+1;
            await saveDecision(run,{...decision,status:"ai_failed",reason:stage2.failureReason,provider:stage2.provider,model:stage2.model});
            console.warn(`[matching check failed] ${stage2.provider} ${stage2.model ?? ""}: ${stage2.failureReason.slice(0, 300)}`);
            if (stage2.retryAfterMs) { retryAfterMs=stage2.retryAfterMs; break jobsLoop; }
            if (state.providerFailures >= PROVIDER_FAILURE_LIMIT) { retryAfterMs=PROVIDER_PAUSE_MS; break jobsLoop; }
            if (checksAreFailing(run.ai_calls, run.failed_count)) break jobsLoop;
            await beat();continue;
          }
          state.providerFailures=0;
          run.input_tokens+=stage2.inputTokens;run.output_tokens+=stage2.outputTokens;
          decision.resumeId=stage2.selectedResumeId ?? decision.resumeId;
          const quality=scheduledSuggestionQuality(stage2);
          // The score spread, to set the cut-off from. No candidate is named.
          console.log(`[matching verdict] ${JSON.stringify({ title: job.title, company: job.company, tier: stage2.tier, score: stage2.score,
            keyword: stage1.bestScore, queued: !quality.reasons.length, blockedBy: quality.reasons.slice(0, 6) })}`);
          if (quality.reasons.length) {
            await saveDecision(run,{...decision,matchQuality:quality,score:stage2.score,status:"below_threshold",reason:`${quality.reasons.join(" ")} ${stage2.reason}`,
              provider:stage2.provider,model:stage2.model,inputTokens:stage2.inputTokens,outputTokens:stage2.outputTokens});
            run.skipped_count++;await beat();continue;
          }
          const queued=await saveReviewPair(run,{...decision,matchQuality:quality,status:"pending_review",score:stage2.score,
            reason:stage2.reason,
            provider:stage2.provider,model:stage2.model,inputTokens:stage2.inputTokens,outputTokens:stage2.outputTokens},
          {alternateResumes:stage1.rankedResumes,aiStatus:"scored",aiTier:stage2.tier,
            aiScore:stage2.score,aiReason:stage2.reason,aiFailureReason:null,
            hardGates:reviewCautions(stage2.hardGates,stage2.assessment),
            assignedBy:config.assigned_by_user_id!,assignedTo:config.application_owner_user_id!});
          if (queued) run.applications_created++; else run.skipped_count++;
          await beat();
        }
      }
      // A job with a failed check stays waiting and is tried again.
      await setEventState(run,job.event_id,aiFailed?"failed":"complete");
      if (providerFailed) await refundAttempt(job.event_id);
      state.completedEventIds.push(job.event_id);state.currentEventId=null;currentEventId=null;await beat();
    }
    if (currentEventId) { await setEventState(run,currentEventId,"pending"); await refundAttempt(currentEventId); }
    // An empty load also covers events whose job has since been deleted.
    const finished=!jobs.length||state.completedEventIds.length>=state.eventIds.length;
    const status=finished?"completed":capped||checksAreFailing(run.ai_calls, run.failed_count)?"partial":"running";
    await checkpointLoggingRun(run,{...state,currentEventId:null,leaseToken:null,leaseUntil:null,
      phase:status!=="running"?"finished":retryAfterMs?"waiting":"queued",
      nextAttemptAt:retryAfterMs?new Date(Date.now()+retryAfterMs).toISOString():null},status);
    run.status=status;
    if (status !== "running") await logRunOutcome(run, config, candidates.length);
    return loggingRunResult(run);
  } catch(error) {
    if (error instanceof ScheduledLoggingLeaseLost) return {...loggingRunResult(run),leaseLost:true};
    const message=(error instanceof Error?error.message:String(error)).slice(0,1000);
    try {
      if(currentEventId) await setEventState(run,currentEventId,"pending");
      const transient=/connection (?:reset|terminated|closed)|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket|fetch failed|network|timeout/i.test(message);
      if(transient && state.recoveries<MAX_RECOVERIES) {
        await checkpointLoggingRun(run,{...state,currentEventId:null,phase:"waiting",leaseToken:null,leaseUntil:null,
          recoveries:state.recoveries+1,nextAttemptAt:new Date(Date.now()+60000).toISOString()},"running",`Temporary connection error; retrying automatically. ${message}`);
        return {...loggingRunResult(run),retrying:true};
      }
      await checkpointLoggingRun(run,{...state,currentEventId:null,phase:"finished",leaseToken:null,leaseUntil:null},"failed",message);
    } catch { /* If storage is unreachable, the lease watchdog recovers the chunk on a later tick. */ }
    throw error;
  }
}

// Kept for scripts and existing callers. The HTTP routes enqueue only;
// this helper performs at most ONE short chunk, never the whole large batch.
export async function runScheduledCandidateLogging(options: {
  triggerType:RunTrigger;actorUserId?:string|null;runKey?:string;
}) {
  const accepted=await enqueueScheduledCandidateLogging(options);
  if ('skipped' in accepted || accepted.status!=="running") return accepted;
  return continueScheduledCandidateLogging();
}
