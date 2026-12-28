// A one-off check before the matching rules change: what the new filter would
// have dropped, and how the new prompt scores pairs the old one already scored.
// Logs job titles and scores only. Remove after the change is made.
import { query } from "@/server/db/neon";
import { prefilterReason } from "@/lib/matchPrefilter";
import { scheduledSuggestionQuality } from "@/lib/scheduledMatchQuality";
import { scoreStage1, scoreStage2 } from "@/server/services/candidateJobScoring";
import { loadCandidates, loadResumes, resolveDescription, toScoringJob } from "@/server/services/scheduledCandidateLoggingService";

export const EVALUATION_START = "2026-12-28T08:10:00Z";
// Only decisions made by the rules in force now compare like with like.
const SCORED_SINCE = "2026-12-27T19:50:00Z";
const SAMPLE = 80;

const rolesOf = (candidate: { preferences: Record<string, unknown> }, resumes: { target_roles: unknown; target_industry: string | null; name: string | null }[]) =>
  [candidate.preferences?.roles, ...resumes.flatMap((r) => [r.target_industry, r.name, ...(Array.isArray(r.target_roles) ? r.target_roles : [])])]
    .filter((v): v is string => typeof v === "string").join("\n");

// The pairs to compare: everything queued or scoring 70 and up, then a spread of
// the rest, in an order that does not change between ticks.
const PAIRS = `
  WITH scored AS (
    SELECT d.id, d.job_id, d.candidate_id, d.match_score, d.status,
      CASE WHEN d.status IN ('pending_review','application_created') THEN 'queued'
           WHEN d.match_score >= 70 THEN 'held' WHEN d.match_score >= 50 THEN 'near' ELSE 'reject' END AS bucket
      FROM scheduled_candidate_logging_decisions d
     WHERE d.provider IS NOT NULL AND d.match_score IS NOT NULL AND d.updated_at >= $2::timestamptz AND d.updated_at < $1::timestamptz)
  SELECT * FROM (
    SELECT *, row_number() OVER (PARTITION BY bucket ORDER BY md5(id::text)) AS n FROM scored) ranked
   WHERE n <= CASE bucket WHEN 'near' THEN 15 WHEN 'reject' THEN 35 ELSE 40 END
   ORDER BY CASE bucket WHEN 'queued' THEN 0 WHEN 'held' THEN 1 WHEN 'near' THEN 2 ELSE 3 END, n`;

async function jobRow(jobId: string) {
  const [job] = await query<any>(
    `SELECT id AS job_id, title, company, location, source_url, apply_url, description_text, raw_description, posted_at::text,
            seniority_level, requires_citizenship, citizenship_countries, export_control_restricted, eligibility_restriction_evidence
       FROM jobs WHERE id = $1`, [jobId]);
  return job;
}

async function replayFilter() {
  const rows = await query<any>(
    `SELECT d.candidate_id, d.match_score, j.title, COALESCE(j.description_text, j.raw_description, '') AS description
       FROM scheduled_candidate_logging_decisions d JOIN jobs j ON j.id = d.job_id
      WHERE d.provider IS NOT NULL AND d.match_score IS NOT NULL AND d.updated_at >= $1::timestamptz
      ORDER BY d.match_score DESC LIMIT 1500`, [SCORED_SINCE]);
  const candidates = await loadCandidates();
  const resumes = await loadResumes(candidates.map((c) => c.id));
  const dropped: Record<string, number> = {};
  const lost: unknown[] = [];
  let checked = 0, good = 0, goodDropped = 0;
  for (const row of rows) {
    const candidate = candidates.find((c) => c.id === row.candidate_id);
    const own = resumes.get(row.candidate_id);
    if (!candidate || !own?.length) continue;
    checked++;
    if (row.match_score >= 70) good++;
    const reason = prefilterReason({ title: row.title, description: row.description,
      resumes: own.map((r) => typeof r.content === "string" ? r.content : JSON.stringify(r.content)), roles: rolesOf(candidate, own) });
    if (!reason) continue;
    dropped[reason] = (dropped[reason] ?? 0) + 1;
    if (row.match_score >= 70) goodDropped++;
    if (row.match_score >= 60 && lost.length < 20) lost.push([row.title, row.match_score, reason]);
  }
  console.log(`[prefilter replay] ${JSON.stringify({ checked, good, goodDropped, dropped, lost })}`);
}

async function comparePair(index: number) {
  const pairs = (await query<any>(PAIRS, [EVALUATION_START, SCORED_SINCE])).slice(0, SAMPLE);
  const pair = pairs[index];
  if (!pair) return;
  const candidates = await loadCandidates();
  const candidate = candidates.find((c) => c.id === pair.candidate_id);
  const job = await jobRow(pair.job_id);
  const resumes = candidate ? (await loadResumes([candidate.id])).get(candidate.id) ?? [] : [];
  if (!candidate || !job || !resumes.length) return;
  const description = await resolveDescription(job);
  const stage1 = scoreStage1(candidate, resumes, description, toScoringJob(job), 3650, true);
  if (!stage1.bestResume) return;
  const [config] = await query<{ custom_prompt: string }>("SELECT custom_prompt FROM scheduled_candidate_logging_config WHERE id = true");
  const result = await scoreStage2({ customPrompt: config?.custom_prompt ?? "", job: toScoringJob(job), candidate, resume: stage1.bestResume, description,
    approvedResumes: resumes, deterministicScore: stage1.bestScore, promptVersion: "lines",
    scheduledExecution: { deadlineAt: Date.now() + 30_000 } });
  const after = result.status === "scored"
    ? { score: result.score, tier: result.tier, queued: !scheduledSuggestionQuality(result).reasons.length,
        blockedBy: scheduledSuggestionQuality(result).reasons, met: result.assessment?.requirements.filter((r) => r.assessment === "met").length,
        of: result.assessment?.requirements.length, in: result.inputTokens, out: result.outputTokens }
    : { failed: result.failureReason.slice(0, 160) };
  console.log(`[prompt compare] ${JSON.stringify({ n: index + 1, total: pairs.length, bucket: pair.bucket, title: job.title, company: job.company,
    before: { score: pair.match_score, queued: pair.bucket === "queued" }, after })}`);
}

/** One step a minute from EVALUATION_START, then nothing. */
export async function matchEvaluationStep(now = new Date()) {
  const index = Math.floor((now.getTime() - Date.parse(EVALUATION_START)) / 60_000);
  if (index < 0 || index > SAMPLE) return;
  try {
    if (index === 0) await replayFilter();
    else await comparePair(index - 1);
  } catch (error) {
    console.warn("[match evaluation] step failed:", error instanceof Error ? error.message : error);
  }
}
