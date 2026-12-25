import { query } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  ANSWER_AUDITOR_SYSTEM, answerAuditorSchema, auditFlagKey, buildAnswerAuditorUserText, guardAnswerAuditor,
  parseAnswerAuditor, type AuditInput, type AuditOutput,
} from "@/lib/ai/ai-apply-agents/answerAuditor";
import { redactAnswerText } from "@/lib/ai/ai-apply-agents/answerPromptData";
import { APPLICATION_PROFILE_NOTES_SECTION, formatApplicationFactValue, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { listCandidateApplicationFacts } from "@/server/services/candidateApplicationFactsService";
import { aiApplyEnrollmentSql, hasAiApplyEnrollment } from "@/server/services/aiApplyEnrollment";
import { refreshAutomationSnapshot } from "@/server/services/automationControls";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { isSensitiveCandidateQuestion } from "./eventSourceContracts";
import { recordAiApplyAgentSuggestion } from "./aiApplySuggestions";

export const ANSWER_AUDITOR_ID = "ai_apply_answer_auditor";
const promptVersion = "answer-auditor-v1";
/** Candidates checked per tick, so a first run over everyone spreads out. */
const BATCH = 3;

const record = (value: unknown): Record<string, any> => value && typeof value === "object" ? value as Record<string, any> : {};
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const words = (...parts: unknown[]) => parts.filter(part => typeof part === "string" && part.trim()).join(", ");

// The shared redaction takes a date or a span of years for a phone number, and
// a removed date looks like a contradiction or a non-answer.
const DATES = /(\b\d{4}-\d{2}(?:-\d{2})?\b|\b(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\b)/;
const auditText = (value: string) => value.split(DATES).map((part, i) => i % 2 ? part : redactAnswerText(part)).join("");
const KINDS: Record<string, string> = { boolean: "yes_no", option: "choice", integer: "number", decimal: "number" };

/** Short numbered lines from approved résumés, without contact details. */
export function auditResumeFacts(contents: unknown[]): AuditInput["resumeFacts"] {
  const lines = new Set<string>();
  for (const content of contents) {
    const resume = record(typeof content === "string" ? (() => { try { return JSON.parse(content); } catch { return {}; } })() : content);
    for (const role of list(resume.experience).map(record))
      lines.add([words(role.title, role.company, role.startDate, role.endDate), ...list(role.bullets).filter(b => typeof b === "string")].join(". "));
    for (const school of list(resume.education).map(record)) lines.add(words(school.degree, school.school, school.graduationDate, school.endDate));
    for (const project of list(resume.projects).map(record)) lines.add(words(project.name ?? project.title, project.description));
    lines.add(words(...list(resume.skills).flatMap(row => typeof row === "string" ? [row] : list(record(row).skills))));
    lines.add(words(...list(resume.certifications).map(row => typeof row === "string" ? row : record(row).name)));
  }
  let length = 0;
  return [...lines].filter(Boolean).map(line => auditText(line).slice(0, 600))
    .filter(line => (length += line.length) <= 9000).map((text, i) => ({ id: `r${i + 1}`, text }));
}

function auditable(fact: CandidateApplicationFact): boolean {
  return fact.reviewState === "approved" && fact.disposition === "known" && fact.value !== null && fact.value !== "" &&
    // An answer kept for one job may differ from another job's.
    fact.jobId === null && fact.section !== APPLICATION_PROFILE_NOTES_SECTION;
}

export async function auditCandidateAnswers(candidateId: string) {
  const facts = (await listCandidateApplicationFacts(candidateId)).filter(auditable)
    // Passwords, codes and account numbers never go to a model.
    .filter(fact => !isSensitiveCandidateQuestion(fact.question))
    // A bare email, link or phone number would arrive as a placeholder and be flagged as one.
    .filter(fact => auditText(String(fact.value)).replace(/\[redacted [a-z]+\]/gi, "").trim()).slice(0, 150);
  if (!facts.length) return null;
  const resumes = await query<{ content: unknown }>(
    "SELECT content FROM base_resumes WHERE candidate_id=$1::uuid AND status='approved' ORDER BY created_at DESC LIMIT 3", [candidateId]);
  const input: AuditInput = { resumeFacts: auditResumeFacts(resumes.map(row => row.content)), answers: facts.map((fact, i) =>
    // Short ids, because one miscopied uuid would reject the whole reply.
    ({ id: `a${i + 1}`, question: auditText(fact.question).slice(0, 300), value: auditText(formatApplicationFactValue(fact.value!)).slice(0, 500),
      kind: KINDS[fact.valueKind ?? ""] ?? fact.valueKind ?? "text" })) };
  // Staff need a ticket to see a flag: the newest one still open.
  const [ticket] = await query<{ id: string }>(
    `SELECT id FROM applications WHERE candidate_id=$1::uuid AND applied_at IS NULL AND ae_applied_at IS NULL
      ORDER BY (assigned_to_user_id IS NOT NULL) DESC, updated_at DESC, id LIMIT 1`, [candidateId]);
  const run = await runAiApplyAgent<AuditInput, AuditOutput>({
    automationId: ANSWER_AUDITOR_ID, promptVersion, input, candidateId, context: { applicationId: ticket?.id },
    system: ANSWER_AUDITOR_SYSTEM, buildUserText: buildAnswerAuditorUserText, responseSchema: answerAuditorSchema,
    parse: parseAnswerAuditor, guard: guardAnswerAuditor,
    summarize: output => ({ answers: input.answers.length, flags: output.flags.length }),
    confidence: output => Math.min(1, ...output.flags.map(flag => flag.confidence)),
    actsInLease: true, autoAllowed: false, maxTokens: 2500, timeoutMs: 45000,
  });
  if (run.mode !== "suggest" || run.outcome !== "ok" || !run.output || !run.runId || !ticket) return run;
  // A finding a person already decided on the same answers is not raised again.
  const raised = new Set((await query<{ key: string }>(
    "SELECT payload->>'flagKey' AS key FROM ai_apply_agent_suggestions WHERE automation_id=$1 AND candidate_id=$2::uuid",
    [ANSWER_AUDITOR_ID, candidateId])).map(row => row.key));
  const byId = new Map(facts.map((fact, i) => [`a${i + 1}`, fact]));
  for (const flag of run.output.flags) {
    const answer = byId.get(flag.answerId)!;
    const against = flag.code === "contradicts_answer" ? byId.get(flag.againstId!) : undefined;
    const flagKey = `${flag.code}@${[answer, against].filter(Boolean).map(fact => `${fact!.id}.${fact!.revision}`).sort().join(",")}`;
    if (raised.has(flagKey)) continue;
    await recordAiApplyAgentSuggestion({ runId: run.runId, automationId: ANSWER_AUDITOR_ID, applicationId: ticket.id, candidateId,
      kind: "answer_audit_flag", payload: { flagKey, code: flag.code,
        answerId: answer.id, revision: answer.revision, question: answer.question, value: formatApplicationFactValue(answer.value!),
        ...(against && { againstId: against.id, againstRevision: against.revision, againstQuestion: against.question,
          againstValue: formatApplicationFactValue(against.value!) }) },
      evidence: { confidence: flag.confidence } });
  }
  return run;
}

/** Enrolled candidates never checked, or with an answer approved since a check over a day old. */
export async function runAnswerAuditSweep() {
  const { mode, max_calls_per_hour: cap } = await getAiApplyAgentSetting(ANSWER_AUDITOR_ID);
  if (mode !== "shadow" && mode !== "suggest") return { checked: 0 };
  await refreshAutomationSnapshot();
  if (!hasAiApplyEnrollment()) return { checked: 0 };
  const due = await query<{ candidateId: string }>(
    `WITH enrolled AS (SELECT DISTINCT a.candidate_id FROM applications a WHERE ${aiApplyEnrollmentSql("a")}),
     spent AS (SELECT count(*)::int AS calls FROM ai_apply_agent_runs
                WHERE automation_id=$1 AND created_at > now()-interval '1 hour')
     SELECT e.candidate_id AS "candidateId" FROM enrolled e
       JOIN LATERAL (SELECT max(reviewed_at) AS approved_at FROM candidate_application_facts f
                      WHERE f.candidate_id=e.candidate_id AND f.review_state='approved') f ON f.approved_at IS NOT NULL
       -- A failed call is tried again an hour later, and so is a check without its second opinion, which keeps no flag.
       -- A check in Shadow showed staff nothing, so Suggest starts over.
       LEFT JOIN LATERAL (SELECT max(created_at) FILTER (WHERE r.outcome NOT IN ('route_error','parse_error') AND r.mode=$4
                                   AND COALESCE(r.summary->>'verification','') NOT IN ('unavailable','limited')) AS checked_at,
                                 max(created_at) AS tried_at FROM ai_apply_agent_runs r
                      WHERE r.automation_id=$1 AND r.candidate_id=e.candidate_id) r ON true
      WHERE (r.tried_at IS NULL OR r.tried_at < now()-interval '1 hour' OR r.checked_at=r.tried_at) AND (r.checked_at IS NULL OR (f.approved_at > r.checked_at AND r.checked_at < now()-interval '1 day'))
      ORDER BY r.checked_at NULLS FIRST
      LIMIT GREATEST(0, LEAST($2::int, $3::int - (SELECT calls FROM spent)))`,
    [ANSWER_AUDITOR_ID, BATCH, cap, mode]);
  for (const row of due) await auditCandidateAnswers(row.candidateId);
  return { checked: due.length };
}
