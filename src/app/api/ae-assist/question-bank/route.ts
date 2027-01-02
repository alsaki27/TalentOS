import { NextResponse } from "next/server";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { APPLICATION_WORKER_ROLES, MASTER_DATA_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import {
  APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionKey, isApplicationFactUuid, parseApplicationFactDraft,
} from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion, STAFF_REVIEW_PREFIX } from "@/lib/globalApplicationAnswers";
import { bankQuestionSort, isAnswerableSort, unansweredBankQuestions, type BankQuestion } from "@/lib/questionBank";
import { writtenAnswerIssue } from "@/lib/writtenAnswer";
import {
  createApplicationFactDraft, listCandidateApplicationFacts, listGlobalApplicationAnswers,
} from "@/server/services/candidateApplicationFactsService";
import { query } from "@/server/db/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const fail = (message: string, status: number) => json({ error: message }, status);
const missingTable = (cause: unknown) => (cause as { code?: string } | null)?.code === "42P01";
const columns = `id, question, choices, sort, forms_asking AS forms`;

// Managers may prepare any candidate. Other staff only those with an open ticket assigned to them.
const candidatesFor = (userId: string, all: boolean) => all
  ? query<{ id: string; name: string }>(`SELECT id, name FROM candidates ORDER BY name, id LIMIT 1000`)
  : query<{ id: string; name: string }>(
    `SELECT DISTINCT c.id, c.name FROM candidates c JOIN applications a ON a.candidate_id=c.id
      WHERE COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND a.assigned_to_user_id=$1
      ORDER BY c.name, c.id LIMIT 1000`, [userId]);

async function savedQuestions(candidateId: string) {
  const facts = (await listCandidateApplicationFacts(candidateId))
    .filter(fact => fact.reviewState !== "revoked" && fact.section !== APPLICATION_PROFILE_NOTES_SECTION);
  const shared = (await listGlobalApplicationAnswers())
    .filter(row => !row.sourceRef?.startsWith(STAFF_REVIEW_PREFIX) && isGlobalApplicationAnswerQuestion(row.question));
  return [...facts, ...shared].map(item => item.question);
}

export async function GET(request: Request) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const params = new URL(request.url).searchParams;
  const candidateId = params.get("candidateId");
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const canApprove = hasRole(context.profile, MASTER_DATA_MANAGER_ROLES);
  try {
    const candidates = await candidatesFor(context.user.id, canApprove);
    const empty = { candidates, canApprove, ready: true, questions: [], selfIdentify: [], total: 0, page: 1, pageSize: PAGE_SIZE };
    if (!candidateId) return json(empty);
    if (!candidates.some(item => item.id === candidateId)) return fail("This candidate has no open ticket assigned to you.", 403);
    let bank: BankQuestion[];
    try {
      bank = await query<BankQuestion>(`SELECT ${columns} FROM application_question_bank`);
    } catch (cause) {
      if (missingTable(cause)) return json({ ...empty, ready: false });
      throw cause;
    }
    const { open, selfIdentify } = unansweredBankQuestions(bank, await savedQuestions(candidateId));
    const current = Math.min(page, Math.max(1, Math.ceil(open.length / PAGE_SIZE)));
    return json({ ...empty, questions: open.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
      selfIdentify: selfIdentify.slice(0, PAGE_SIZE), total: open.length, page: current });
  } catch {
    return fail("The question bank is temporarily unavailable.", 500);
  }
}

export async function POST(request: Request) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try { assertStaffOperatorOrigin(request); } catch { return fail("Same-origin operator request required.", 403); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const candidateId = body?.candidateId;
  const questionId = body?.questionId;
  if (!isApplicationFactUuid(candidateId) || !isApplicationFactUuid(questionId))
    return fail("Choose a candidate and a question.", 400);
  const userId = context.profile.user_id;
  // The same rule as the candidate profile: only managers and admins approve.
  const approve = hasRole(context.profile, MASTER_DATA_MANAGER_ROLES);
  try {
    const candidates = await candidatesFor(context.user.id, approve);
    if (!candidates.some(item => item.id === candidateId)) return fail("This candidate has no open ticket assigned to you.", 403);
    const [row] = await query<BankQuestion>(`SELECT ${columns} FROM application_question_bank WHERE id=$1`, [questionId]);
    if (!row || !isAnswerableSort(bankQuestionSort(row.question, row.sort)))
      return fail("This question cannot be answered here.", 400);
    const valueKind = row.choices.length ? "option" : body?.valueKind;
    if (row.choices.length && !row.choices.includes(body?.value as string)) return fail("Choose one of the listed options.", 400);
    const draft = parseApplicationFactDraft({
      section: "Screening", question: row.question, disposition: "known", valueKind, value: body?.value,
      sourceKind: "document", sourceRef: `staff-entry:${userId}`, expiresAt: null,
    });
    if (!draft) return fail("Enter an answer that matches the answer type.", 400);
    const issue = writtenAnswerIssue(draft.question, draft.value);
    if (issue) return fail(issue, 400);
    const key = applicationQuestionKey(row.question);
    const facts = await listCandidateApplicationFacts(candidateId);
    if (facts.some(fact => fact.reviewState !== "revoked" && fact.section !== APPLICATION_PROFILE_NOTES_SECTION &&
        applicationQuestionKey(fact.question) === key))
      return fail("This candidate already has an answer for this question. Review it on their profile.", 409);
    const fact = approve
      ? await createApplicationFactDraft(candidateId, draft, userId, true)
      : await createApplicationFactDraft(candidateId, draft, userId);
    if (!fact) return fail("This candidate already has an answer for this question, or the answer bank is full.", 409);
    return json({ saved: true, approved: approve }, 201);
  } catch {
    return fail("Could not save this answer. Try again.", 500);
  }
}
