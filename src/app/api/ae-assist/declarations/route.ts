import { NextResponse } from "next/server";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { applicationQuestionKey, isApplicationFactUuid, parseApplicationFactDraft, type CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { declarationKeys, sponsorshipContradiction, STANDARD_DECLARATIONS, type DeclarationsForCandidate } from "@/lib/standardDeclarations";
import { createApplicationFactDraft, listCandidateApplicationFactsForCandidates, reviewApplicationFact } from "@/server/services/candidateApplicationFactsService";
import { query } from "@/server/db/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers });
// A start date goes stale, so the candidate is asked again after this long.
const START_DATE_DAYS = 60;
// An approved answer past its expiry reaches no form, so it counts as missing.
const expired = (fact: CandidateApplicationFact) =>
  fact.reviewState === "approved" && !!fact.expiresAt && Date.parse(fact.expiresAt) <= Date.now();

// Candidates with open tickets that this person may work on. No profile field
// that could look like a suggested answer is read.
const openCandidates = (candidateId: string | null, userId: string, all: boolean) =>
  query<{ candidateId: string; candidateName: string; openTickets: number }>(
    `SELECT c.id AS "candidateId",c.name AS "candidateName",count(a.id)::int AS "openTickets"
       FROM candidates c JOIN applications a ON a.candidate_id=c.id
      WHERE COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND ($2::boolean OR a.assigned_to_user_id=$1) AND ($3::uuid IS NULL OR c.id=$3::uuid)
      GROUP BY c.id ORDER BY count(a.id) DESC,c.name,c.id LIMIT 200`, [userId, all, candidateId]);

export async function GET() {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try {
    const candidates = await openCandidates(null, context.user.id, hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES));
    if (!candidates.length) return NextResponse.json({ candidates: [] }, { headers });
    const ids = candidates.map(item => item.candidateId);
    const [facts, waiting] = await Promise.all([
      listCandidateApplicationFactsForCandidates(ids),
      query<{ candidateId: string; applicationId: string; question: string }>(
        `SELECT latest.candidate_id AS "candidateId",latest.application_id AS "applicationId",asked.question
           FROM (SELECT DISTINCT ON (application_id) application_id,candidate_id,status,result
                   FROM browser_worker_queue_jobs WHERE candidate_id=ANY($1::uuid[])
                  ORDER BY application_id,created_at DESC,id DESC) latest
          CROSS JOIN LATERAL jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(latest.result->'missingQuestions')='array' THEN latest.result->'missingQuestions' ELSE '[]'::jsonb END
          ) asked(question)
          WHERE latest.status='needs_human'`, [ids]),
    ]);
    const factsOf = (candidateId: string): CandidateApplicationFact[] => facts.get(candidateId) ?? [];
    const result: DeclarationsForCandidate[] = candidates.flatMap(candidate => {
      const needed = STANDARD_DECLARATIONS.flatMap(declaration => {
        const keys = declarationKeys(declaration);
        const saved = factsOf(candidate.candidateId).filter(fact => fact.reviewState !== "revoked" && !expired(fact) && keys.has(applicationQuestionKey(fact.question)));
        if (saved.some(fact => fact.reviewState === "approved")) return [];
        const tickets = new Set(waiting.filter(row => row.candidateId === candidate.candidateId &&
          keys.has(applicationQuestionKey(row.question))).map(row => row.applicationId));
        return [{ key: declaration.key, question: declaration.question, type: declaration.type,
          waitingTickets: tickets.size, hasDraft: saved.length > 0 }];
      }).sort((a, b) => b.waitingTickets - a.waitingTickets);
      return needed.length ? [{ ...candidate, needed }] : [];
    });
    // The candidates whose answers unblock the most tickets come first.
    const unblocks = (item: DeclarationsForCandidate) => item.needed.reduce((sum, entry) => sum + entry.waitingTickets, 0);
    return NextResponse.json({ candidates: result.sort((a, b) => unblocks(b) - unblocks(a)) }, { headers });
  } catch {
    return fail("Standard declarations are temporarily unavailable", 500);
  }
}

export async function POST(request: Request) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try { assertStaffOperatorOrigin(request); } catch { return fail("Same-origin operator request required.", 403); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const declaration = STANDARD_DECLARATIONS.find(item => item.key === body?.key);
  const candidateId = body?.candidateId;
  if (!declaration || !isApplicationFactUuid(candidateId)) return fail("Choose a candidate and a declaration.", 400);
  const userId = context.profile.user_id;
  const date = declaration.type === "date";
  const draft = parseApplicationFactDraft({
    section: "Standard declarations", question: declaration.question, disposition: "known",
    valueKind: date ? "date" : "boolean", value: body?.value,
    sourceKind: "candidate_attested", sourceRef: `staff-entry:${userId}`,
    expiresAt: date ? new Date(Date.now() + START_DATE_DAYS * 86_400_000).toISOString() : null,
  });
  if (!draft) return fail(date ? "Enter a date." : "Choose Yes or No.", 400);
  try {
    const mine = await openCandidates(candidateId, context.user.id, hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES));
    if (!mine.length) return fail("This candidate has no open ticket assigned to you.", 403);
    const keys = declarationKeys(declaration);
    const facts = (await listCandidateApplicationFactsForCandidates([candidateId])).get(candidateId) ?? [];
    const saved = facts.filter(fact => fact.reviewState !== "revoked" && keys.has(applicationQuestionKey(fact.question)));
    if (saved.some(fact => !expired(fact)))
      return fail("This candidate already has an answer for this question. Review it on their profile.", 409);
    if (sponsorshipContradiction(declaration.key, body?.value, facts.filter(fact => fact.reviewState === "approved")))
      return fail("This contradicts the candidate's saved sponsorship answers. Check with the candidate.", 409);
    // An expired answer would block the new one, so it is retired first.
    for (const old of saved) await reviewApplicationFact(candidateId, old.id, old.revision, "revoke", userId);
    const fact = await createApplicationFactDraft(candidateId, draft, userId, true);
    if (!fact) return fail("This candidate already has an answer for this question, or the answer bank is full.", 409);
    return NextResponse.json({ saved: true }, { status: 201, headers });
  } catch {
    return fail("Could not save this answer. Try again.", 500);
  }
}
