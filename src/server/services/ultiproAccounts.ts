import { queryOne } from "@/server/db/neon";

/** The employer code that starts an UltiPro (UKG Pro Recruiting) posting's path, in upper case. */
export function ultiproEmployer(jobUrl: string): string | null {
  try {
    const url = new URL(jobUrl);
    if (!/^https:\/\/recruiting2?\.ultipro\.com$/.test(url.origin) || url.username || url.password) return null;
    return /^\/([A-Za-z0-9]{3,40})\/JobBoard\/[0-9a-f-]{36}\/OpportunityDetail\/?$/i.exec(url.pathname)?.[1].toUpperCase() ?? null;
  } catch {
    return null;
  }
}

/**
 * Every employer on UltiPro has separate candidate accounts, but TalentOS keeps
 * one saved sign-in per candidate and site address. If the saved one came from
 * another employer, using it here would fail and mark a good password as wrong,
 * so this ticket's account steps are refused. The ticket's own address names
 * the employer; a job may list an aggregator link.
 */
export async function ultiproSignInFitsTicket(candidateId: string, jobUrl: string): Promise<boolean> {
  const employer = ultiproEmployer(jobUrl);
  if (!employer) return false;
  const row = await queryOne<{ other: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM candidate_employer_credential_versions v
        WHERE v.candidate_id = $1::uuid AND v.portal_origin = $2
          AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs q
            WHERE q.application_id = v.application_id AND lower(q.job_url) LIKE lower($2 || '/' || $3 || '/jobboard/%'))
     ) AS other`, [candidateId, new URL(jobUrl).origin, employer]);
  return row?.other === false;
}
