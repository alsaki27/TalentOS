import { query, queryOne } from "@/server/db/neon";
import { isExcludedLinkedInOrIndeedHost } from "@/lib/ai/ai-apply-agents/excludedPortals";

/**
 * Candidate-authorized employer portal terms acceptance (WP7).
 * A manager records once that a candidate agreed the lab PC bot may tick an employer
 * portal's terms checkbox. The worker is told only when the server switch is on, the
 * authorization is current, and the ticket's portal is not LinkedIn or Indeed.
 */
export const EMPLOYER_TERMS_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const EMPLOYER_TERMS_NOTE_MAX = 500;
export const CURRENT_EMPLOYER_TERMS_VERSION = "employer-terms-v1";

export class EmployerTermsError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export type EmployerTermsAuthorizationState = {
  authorized: boolean;
  authorizationVersion: string | null;
  authorizedBy: { id: string; name: string | null } | null;
  authorizedAt: string | null;
  revokedAt: string | null;
  note: string | null;
  botAcceptanceEnabled: boolean;
};

/** Strictly "true" turns it on; anything else (unset, "false", garbage) is off. */
export function botTermsAcceptanceEnabled(): boolean {
  return process.env.AI_APPLY_BOT_TERMS_ACCEPTANCE_ENABLED === "true";
}

type Row = { authorized: boolean; authorization_version: string; authorized_by: string | null; authorized_by_name: string | null;
  authorized_at: string; revoked_at: string | null; note: string | null };

function toState(row: Row | null): EmployerTermsAuthorizationState {
  const botAcceptanceEnabled = botTermsAcceptanceEnabled();
  if (!row) return { authorized: false, authorizationVersion: null, authorizedBy: null, authorizedAt: null, revokedAt: null, note: null, botAcceptanceEnabled };
  const current = row.authorized === true && row.revoked_at === null;
  return {
    authorized: current, authorizationVersion: row.authorization_version,
    authorizedBy: row.authorized_by ? { id: row.authorized_by, name: row.authorized_by_name } : null,
    authorizedAt: row.authorized_at, revokedAt: row.revoked_at, note: row.note, botAcceptanceEnabled,
  };
}

const SELECT_STATE = `SELECT t.authorized, t.authorization_version, t.authorized_by, p.display_name AS authorized_by_name,
    t.authorized_at, t.revoked_at, t.note
  FROM candidate_employer_terms_authorizations t LEFT JOIN profiles p ON p.user_id = t.authorized_by
  WHERE t.candidate_id = $1::uuid`;

async function assertCandidate(candidateId: string) {
  const found = await queryOne<{ id: string }>(`SELECT id FROM candidates WHERE id = $1::uuid`, [candidateId]);
  if (!found) throw new EmployerTermsError(404, "Candidate not found.");
}

export async function getEmployerTermsAuthorization(candidateId: string): Promise<EmployerTermsAuthorizationState> {
  await assertCandidate(candidateId);
  return toState(await queryOne<Row>(SELECT_STATE, [candidateId]));
}

export function parseEmployerTermsInput(body: unknown): { authorized: boolean; authorizationVersion: string; note: string | null } {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["authorized", "authorizationVersion", "note"].includes(key))) {
    throw new EmployerTermsError(400, "Invalid employer terms authorization.");
  }
  const { authorized, authorizationVersion, note } = body as Record<string, unknown>;
  if (typeof authorized !== "boolean") throw new EmployerTermsError(400, "authorized must be true or false.");
  if (typeof authorizationVersion !== "string" || !EMPLOYER_TERMS_VERSION_PATTERN.test(authorizationVersion)) {
    throw new EmployerTermsError(400, "authorizationVersion is required (letters, digits, dot, dash, underscore; up to 64).");
  }
  if (note !== undefined && note !== null && (typeof note !== "string" || note.length > EMPLOYER_TERMS_NOTE_MAX)) {
    throw new EmployerTermsError(400, `note must be ${EMPLOYER_TERMS_NOTE_MAX} characters or fewer.`);
  }
  return { authorized, authorizationVersion, note: typeof note === "string" && note.trim() ? note.trim() : null };
}

/** Authorize (or re-authorize) a candidate. The authorization and its event are written in one statement. */
export async function authorizeEmployerTerms(candidateId: string, actorId: string, input: { authorizationVersion: string; note: string | null }) {
  await assertCandidate(candidateId);
  await queryOne(
    `WITH upserted AS (
       INSERT INTO candidate_employer_terms_authorizations(candidate_id, authorized, authorization_version, authorized_by, authorized_at, revoked_at, note)
       VALUES ($1::uuid, true, $2, $3::uuid, now(), NULL, $4)
       ON CONFLICT (candidate_id) DO UPDATE SET authorized = true, authorization_version = EXCLUDED.authorization_version,
         authorized_by = EXCLUDED.authorized_by, authorized_at = EXCLUDED.authorized_at, revoked_at = NULL, note = EXCLUDED.note
       RETURNING candidate_id, authorization_version, authorized_by, authorized_at
     ) INSERT INTO candidate_employer_terms_authorization_events(candidate_id, action, actor, at, version)
       SELECT candidate_id, 'authorized', authorized_by, authorized_at, authorization_version FROM upserted RETURNING id`,
    [candidateId, input.authorizationVersion, actorId, input.note]);
  return toState(await queryOne<Row>(SELECT_STATE, [candidateId]));
}

/** Revoke a current authorization. Returns null when there was nothing to revoke. */
export async function revokeEmployerTerms(candidateId: string, actorId: string) {
  await assertCandidate(candidateId);
  const revoked = await queryOne<{ id: string }>(
    `WITH revoked AS (
       UPDATE candidate_employer_terms_authorizations SET authorized = false, revoked_at = now()
        WHERE candidate_id = $1::uuid AND authorized = true AND revoked_at IS NULL
        RETURNING candidate_id, authorization_version, revoked_at
     ) INSERT INTO candidate_employer_terms_authorization_events(candidate_id, action, actor, at, version)
       SELECT candidate_id, 'revoked', $2::uuid, revoked_at, authorization_version FROM revoked RETURNING id`,
    [candidateId, actorId]);
  if (!revoked) return null;
  return toState(await queryOne<Row>(SELECT_STATE, [candidateId]));
}

function excludedOrigin(value: string | null | undefined): boolean {
  if (!value) return false;
  try { return isExcludedLinkedInOrIndeedHost(new URL(value).hostname); } catch { return true; }
}

/**
 * True only when the server switch is on, the candidate holds a current authorization, and the
 * leased ticket's portal is not LinkedIn or Indeed. Fails closed: an unreadable URL or a schema
 * that has not been migrated yet means "not authorized".
 */
export async function isEmployerTermsAuthorizedForTicket(input: {
  candidateId: string; jobUrl: string | null | undefined; policyOrigin?: string | null; policyPortal?: string | null; routeDestinationUrl?: string | null;
}): Promise<boolean> {
  if (!botTermsAcceptanceEnabled()) return false;
  if (input.policyPortal === "linkedin" || input.policyPortal === "indeed") return false;
  if (!input.jobUrl || excludedOrigin(input.jobUrl) || excludedOrigin(input.policyOrigin) || excludedOrigin(input.routeDestinationUrl)) return false;
  try {
    const rows = await query<{ ok: boolean }>(
      `SELECT true AS ok FROM candidate_employer_terms_authorizations
        WHERE candidate_id = $1::uuid AND authorized = true AND revoked_at IS NULL`, [input.candidateId]);
    return rows.length === 1;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "42P01") return false;
    throw error;
  }
}
