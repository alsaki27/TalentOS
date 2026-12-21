import { applicationQuestionKey, normalizeApplicationQuestion, resolveApplicationFacts,
  type ApplicationFactProfile, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { exactReportedOption, parseReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { query } from "@/server/db/neon";
import { listCandidateApplicationFacts, loadApplicationFactProfile } from "./candidateApplicationFactsService";
import { portalPermission } from "./portalPermission";

type Seen = { candidateId: string; jobId: string; question: string; choices: unknown; requestId: string };
export type QuestionPreflight = { expected: number; approved: number; needsReview: number };

// Match only the candidate's own reviewed evidence. No global answers, agent
// suggestions, profile defaults or prior entered values belong in this forecast.
export function forecastQuestions(candidateId: string, jobId: string, history: Seen[],
  facts: CandidateApplicationFact[], profile: ApplicationFactProfile, now = Date.now()): QuestionPreflight {
  const groups = new Map<string, { latest: Seen; attempts: Set<string> }>();
  for (const row of history) {
    if (row.candidateId !== candidateId || !row.question || row.question.length > 400) continue;
    const key = applicationQuestionKey(row.question);
    if (!key) continue;
    const group = groups.get(key) ?? { latest: row, attempts: new Set<string>() };
    group.attempts.add(row.requestId);
    groups.set(key, group);
  }
  const prompts = [...groups.values()].sort((a,b) => b.attempts.size-a.attempts.size).slice(0,30).map(g=>g.latest);
  const { answers, evidence } = resolveApplicationFacts(facts,candidateId,jobId,profile,prompts.map(p=>p.question),now);
  let approved = 0;
  for (const { question, choices, jobId: observedJob } of prompts) {
    const proof = evidence[question];
    if (!proof) continue;
    const fact = facts.find(f=>f.candidateId===candidateId && f.id===proof.factId && f.revision===proof.revision);
    if (!fact || !fact.reviewedAt || !(Date.parse(fact.reviewedAt)<=now) || (fact.jobId && fact.jobId!==jobId) ||
        (fact.sourceKind!=="candidate_attested" && fact.sourceKind!=="profile" &&
          !(fact.sourceKind==="document" && fact.sourceRef.startsWith("staff-entry:")))) continue;
    if (observedJob!==jobId && /\b(this (?:job|role|position|company|employer|posting)|salary|pay rate|sponsor\w*|authoriz\w*|citizen\w*|disabilit\w*|veteran|gender|race|ethnicity|attest\w*|consent)\b/i
      .test(normalizeApplicationQuestion(question))) continue;
    const reports = parseReportedQuestionChoices(choices===null ? [] : [choices],[question]);
    if (!reports || (reports.length ? fact.valueKind!=="option" || reports[0].ambiguousChoices?.length ||
        !exactReportedOption(reports[0],answers[question]) : fact.valueKind==="option")) continue;
    approved++;
  }
  return {expected:prompts.length,approved,needsReview:prompts.length-approved};
}

// Never turn a prediction or a failed history read into a queue decision.
// Read only under the same current authorization as a protected facts read.
export async function questionPreflight(applicationId: string, grantId?: string): Promise<QuestionPreflight | undefined> {
  if (!grantId || process.env.AI_APPLY_QUESTION_PREFLIGHT_V1!=="true") return;
  try {
    if ((await portalPermission(applicationId,"facts"))?.id!==grantId) return;
    const history = await query<Seen & { currentJob: string }>(`SELECT h.candidate_id AS "candidateId",
        g.job_id AS "currentJob", h.job_id AS "jobId",h.question,h.choice_report AS choices,h.request_id AS "requestId"
      FROM ai_apply_portal_grants g JOIN candidates c ON c.id=g.candidate_id AND c.status='active' AND c.pipeline_stage='applying'
      JOIN candidate_portal_questions h ON h.candidate_id=g.candidate_id AND h.source='queue_missing'
      JOIN browser_worker_queue_jobs q ON q.id=h.request_id AND q.queue_lane='ai_apply'
        AND q.candidate_id=h.candidate_id AND q.application_id=h.application_id AND q.job_id=h.job_id
      JOIN ai_apply_portal_grants prior ON prior.id=q.portal_access_id AND prior.destination=q.job_url
        AND prior.candidate_id=q.candidate_id AND prior.application_id=q.application_id AND prior.job_id=q.job_id
        AND prior.revoked_at IS NULL AND prior.route_id=q.application_route_id AND prior.route_version=q.application_route_version
        AND (prior.tenant,prior.region,prior.employer,prior.adapter)=(g.tenant,g.region,g.employer,g.adapter)
        AND split_part(prior.destination,'/',3)=split_part(g.destination,'/',3)
      WHERE g.id=$1 AND g.application_id=$2 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
        AND 'facts'=ANY(g.operations) AND h.detected_at<=now()
      ORDER BY h.detected_at DESC,h.id DESC LIMIT 200`,[grantId,applicationId]);
    if (!history.length) return;
    const { candidateId, currentJob } = history[0];
    const [facts,profile] = await Promise.all([listCandidateApplicationFacts(candidateId),loadApplicationFactProfile(candidateId)]);
    if (!profile || (await portalPermission(applicationId,"facts"))?.id!==grantId) return;
    const summary = forecastQuestions(candidateId,currentJob,history,facts,profile);
    return summary.expected ? summary : undefined;
  } catch {
    // The optional history migration can lag the application during rollout.
    return;
  }
}
