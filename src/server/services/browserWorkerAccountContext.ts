import { portalKey } from "@/lib/employerAccountObservation";
import { queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError, withQueueLease } from "./browserWorkerQueueService";

type AccountRow = { state: string; login_email: string; last_event_at: string | null };
type CredentialRow = { state: "pending" | "confirmed"; login_email: string; encrypted_password: string };

function normalizeOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 253) throw new BrowserWorkerQueueError(400, "Invalid account site");
  let url: URL;
  try { url = new URL(value); } catch { throw new BrowserWorkerQueueError(400, "Invalid account site"); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || value !== url.origin) {
    throw new BrowserWorkerQueueError(400, "Account site must be an HTTPS origin");
  }
  return url.origin;
}

/** Read-only account context, scoped to the candidate and employer tenant on a live lease. */
export async function getBrowserWorkerAccountContext(request: Request, requestId: unknown, rawOrigin: unknown) {
  const origin = normalizeOrigin(rawOrigin);
  return withQueueLease(request, requestId, async job => {
    if (job.queue_lane !== "ai_apply") throw new BrowserWorkerQueueError(403, "Account context is limited to AI Apply tickets");
    if (new URL(job.job_url).origin !== origin) throw new BrowserWorkerQueueError(403, "Account site does not match this leased ticket");

    const key = portalKey(new URL(job.job_url));
    const account = await queryOne<AccountRow>(
      `SELECT state,login_email,last_event_at FROM candidate_employer_accounts
        WHERE candidate_id=$1::uuid AND portal_key=$2 LIMIT 1`, [job.candidate_id, key]);

    // Credential records are origin-scoped. When the ledger key includes a path,
    // that path identifies a shared-host tenant the credential schema cannot bind
    // to; matching email is insufficient because candidates commonly reuse it.
    // Until credentials gain portal_key, availability is unknown on those hosts.
    const credentialCanBeBoundToPortal = key === origin;
    const version = credentialCanBeBoundToPortal && account?.login_email ? await queryOne<CredentialRow>(
      `SELECT state,login_email,encrypted_password FROM candidate_employer_credential_versions
        WHERE candidate_id=$1::uuid AND portal_origin=$2 AND lower(login_email)=lower($3)
          AND source IN ('ae_signup','ae_reset','ae_login','worker_signup','worker_reset')
          AND state IN ('pending','confirmed')
        ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1`,
      [job.candidate_id, origin, account.login_email]) : null;
    const legacy = version || !credentialCanBeBoundToPortal || !account?.login_email ? null : await queryOne<CredentialRow>(
      `SELECT state,login_email,encrypted_password FROM candidate_employer_credentials
        WHERE candidate_id=$1::uuid AND portal_origin=$2 AND lower(login_email)=lower($3) LIMIT 1`,
      [job.candidate_id, origin, account.login_email]);
    const credential = version ?? legacy;
    const credentialAvailable = Boolean(credentialCanBeBoundToPortal && account?.login_email && credential?.login_email &&
      account.login_email.toLowerCase() === credential.login_email.toLowerCase() &&
      credential.encrypted_password?.startsWith("enc:"));

    return {
      candidateId: job.candidate_id,
      portalOrigin: origin,
      portalKey: key,
      accountState: !account ? "unknown" : account.state === "signup_confirmed" ? "confirmed" : "pending",
      credentialAvailable,
      credentialState: credentialAvailable ? credential!.state : null,
      observedAt: account?.last_event_at ?? null,
    } as const;
  });
}
