import { createHash } from "node:crypto";
import { parseReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionKey, normalizeApplicationQuestion, resolveApplicationFacts,
  type ApplicationFactProfile, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { query } from "@/server/db/neon";
import { scopedQuestionsEnabled } from "./aiApplyRecoveryEvidence";
import { travelOptionAnswer, travelQuestionKey } from "@/lib/travelQuestions";

type Scope = { appNumber?:number|null; host: string; tenant: string; adapter: string; region: string; employer: string;
  company: string; title: string; location: string | null; assignee: string | null; grant: string };
export type ObservedRun = { id: string; candidate_id: string; questions: string[];
  choice_reports: unknown; scope?: Scope | null; reason: string };
type Link = { request_id: string; fact_id: string; fact_revision: number; scope_digest: string };

export function groupScopeSql() {
  if (!scopedQuestionsEnabled()) return "";
  return `, (SELECT jsonb_build_object('host',split_part(g.destination,'/',3),'tenant',g.tenant,'adapter',g.adapter,
      'region',g.region,'employer',g.employer,'company',j.company,'title',j.title,'location',j.location,
      'assignee',a.assigned_to_user_id,'appNumber',a.app_number,'grant',g.id) FROM ai_apply_portal_grants g WHERE g.id=q.portal_access_id) AS scope`;
}

// Initial reviewed question families. A question with no reported type,
// sensitive wording or unknown context stays local to its own ticket.
export function questionGroupKey(run: ObservedRun, prompt: string) {
  const scope=run.scope;
  if (!scope || !Array.isArray(run.questions) || !run.questions.includes(prompt)) return;
  const key=normalizeApplicationQuestion(prompt);
  if (!key || run.questions.filter(q=>typeof q==="string" && applicationQuestionKey(q)===applicationQuestionKey(prompt)).length!==1) return;
  const reports=parseReportedQuestionChoices(run.choice_reports,run.questions);
  if (!reports) return;
  const report=reports.find(r=>r.question===prompt);
  const options=report?.choices.map(normalizeApplicationQuestion).sort();
  const reusable=Boolean(scope.title?.trim() && scope.location?.trim() && scope.company?.trim() &&
    ((report && !report.ambiguousChoices?.length && (/^(?:preferred shift|shift preference|preferred work schedule|preferred work arrangement)\??$/.test(key) ||
      (travelQuestionKey(prompt) && travelOptionAnswer(true,report.choices) && travelOptionAnswer(false,report.choices))))
      || (!report && /^(?:full name|email address|phone number)$/.test(key))));
  const parts=[run.candidate_id,scope.host,scope.tenant,scope.adapter,scope.region,scope.employer,
    scope.company,scope.title,scope.location,scope.assignee,run.reason,key,options??null,
    report?.ambiguousChoices??[],reusable ? null : run.id];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export type QuestionDecision = {
  question: string; primary: boolean; affected: (number|null)[]; separate: (number|null)[];
  source: "none"|"multiple"|"profile"|"candidate_attested"|"document"|"staff"; expiresAt: string|null;
};

// Only include pending prompts that passed this viewer's ticket permissions.
// Avoid exposing a grant, actor, candidate answer, source reference or digest.
export function deskDecisions(ids: string[], runs: (ObservedRun & {application_id:string})[],
  results: Map<string,{questions:string[]; decisions?:QuestionDecision[]}>,
  factsByCandidate: Map<string,CandidateApplicationFact[]>) {
  const byApp=new Map(runs.filter(r=>r.scope).map(r=>[r.application_id,r]));
  const groups=new Map<string,{id:string;number:number|null;digest:string}[]>();
  for (const id of ids) {
    const run=byApp.get(id);
    if (!run?.scope) continue;
    for (const question of results.get(id)?.questions ?? []) {
      const digest=questionGroupKey(run,question);
      if (!digest) continue;
      const key=JSON.stringify([run.candidate_id,question]);
      const rows=groups.get(key) ?? [];
      rows.push({id,number:run.scope.appNumber??null,digest});
      groups.set(key,rows);
    }
  }
  for (const [key,rows] of groups) {
    const [candidate,question]=JSON.parse(key) as [string,string];
    const prior=(factsByCandidate.get(candidate)??[]).filter(f=>f.candidateId===candidate && f.reviewState!=="revoked" &&
      f.section!==APPLICATION_PROFILE_NOTES_SECTION && applicationQuestionKey(f.question)===applicationQuestionKey(question));
    const source=!prior.length?"none":prior.length>1?"multiple":
      prior[0].sourceKind==="document" && prior[0].sourceRef.startsWith("staff-entry:")?"staff":prior[0].sourceKind;
    for (const row of rows) {
      const matches=rows.filter(r=>r.digest===row.digest);
      const result=results.get(row.id)!;
      (result.decisions??=[]).push({question,primary:matches[0].id===row.id,source,
        expiresAt:prior.length===1?prior[0].expiresAt:null,affected:matches.map(r=>r.number),
        separate:rows.filter(r=>r.digest!==row.digest).map(r=>r.number)});
    }
  }
}

export async function compatibleRuns(source: ObservedRun, question: string, currentBlock: string) {
  const digest=questionGroupKey(source,question);
  if (!digest) return [];
  const peers=await query<ObservedRun>(currentBlock.replace("WHERE a.id = $1",
    "WHERE a.candidate_id=$1 AND q.portal_access_id IS NOT NULL AND a.assigned_to_user_id IS NOT DISTINCT FROM $2::uuid")+
    " ORDER BY q.completed_at,q.id LIMIT 100",[source.candidate_id,source.scope!.assignee]);
  const runs=new Map([source,...peers].map(run=>[run.id,run]));
  return [...runs.values()].flatMap(run=>{
    if (!run.scope || run.candidate_id!==source.candidate_id || questionGroupKey(run,question)!==digest) return [];
    return [{request_id:run.id,grant_id:run.scope.grant,scope_digest:digest}];
  });
}

export async function decisionLinks(runs: ObservedRun[]): Promise<Link[]> {
  const ids=runs.filter(r=>r.scope).map(r=>r.id);
  if (!ids.length) return [];
  try {
    return await query<Link>(`SELECT l.request_id,l.fact_id,l.fact_revision,l.scope_digest
      FROM ai_apply_question_links l JOIN browser_worker_queue_jobs q ON q.id=l.request_id AND q.candidate_id=l.candidate_id
      JOIN candidate_application_facts f ON f.id=l.fact_id AND f.revision=l.fact_revision AND f.candidate_id=l.candidate_id
      WHERE l.request_id=ANY($1::uuid[]) AND f.review_state='approved' AND f.reviewed_at>q.completed_at
        AND f.revoked_at IS NULL AND (f.expires_at IS NULL OR f.expires_at>clock_timestamp())`,[ids]);
  } catch (error) {
    if ((error as {code?:string})?.code==="42P01") return [];
    throw error;
  }
}

// A matching answer label alone cannot release another scoped stop.
export function requireDecisionLinks(run: ObservedRun, pending: Set<string>, reported: string[], profile: ApplicationFactProfile,
  facts: CandidateApplicationFact[], links: Link[]) {
  if (!run.scope) return;
  const { evidence }=resolveApplicationFacts(facts,run.candidate_id,"",profile,reported);
  for (const question of reported) {
    if (pending.has(question)) continue;
    const proof=evidence[question];
    const key=questionGroupKey(run,question);
    if (!proof || !key || !links.some(link=>link.request_id===run.id && link.scope_digest===key &&
        link.fact_id===proof.factId && link.fact_revision===proof.revision)) pending.add(question);
  }
}

// Part of the approval CTE. Insert links only when this exact approval won.
// Later read and route checks repeat eligibility, evidence and ownership checks.
export function decisionLinkCte(param: string) {
  return `, linked AS (
    INSERT INTO ai_apply_question_links(candidate_id,source_request_id,request_id,fact_id,fact_revision,scope_digest)
    SELECT $2,$3,q.id,f.id,f.revision,b.scope_digest
      FROM candidate_insert f CROSS JOIN jsonb_to_recordset(${param}::jsonb)
        AS b(request_id uuid,grant_id uuid,scope_digest text)
      JOIN browser_worker_queue_jobs q ON q.id=b.request_id AND q.candidate_id=$2 AND q.portal_access_id=b.grant_id
      JOIN applications dst ON dst.id=q.application_id AND dst.candidate_id=$2 AND dst.job_id=q.job_id
      JOIN applications src ON src.id=$1 AND src.candidate_id=$2
      WHERE dst.assigned_to_user_id IS NOT DISTINCT FROM src.assigned_to_user_id AND q.status='needs_human'
        AND q.completed_at<now() AND q.result->'missingQuestions' ? $4
        AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=dst.id
          AND (newer.created_at,newer.id)>(q.created_at,q.id))
    ON CONFLICT DO NOTHING
  )`;
}
