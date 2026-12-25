import { isAutomationEffective } from "@/server/services/automationControls";

/**
 * Owner switch for bot-run Workday employer accounts (create, verify from the
 * shared inbox, sign in, reset). Off unless the value is exactly "true".
 * CAPTCHA, SMS and authenticator screens still stop for a person, terms still
 * need their own switch and candidate authorization, and nothing here permits a
 * final application submission.
 */
export function workdayAccountsEnabled(): boolean {
  return process.env.AI_APPLY_WORKDAY_ACCOUNTS_ENABLED === "true";
}

// One tenant label, one data-centre label, then Workday's own domain. Anchored
// at both ends so a look-alike or a deeper subdomain never qualifies.
const TENANT_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.wd[0-9]{1,4}\.myworkdayjobs\.com$/;

/** True only for an exact HTTPS Workday tenant origin, with no port, path or credentials. */
export function isWorkdayTenantOrigin(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 253) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && value === url.origin && !url.port && TENANT_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Whether the worker holding this ticket may create or recover the candidate's
 * account on the ticket's own Workday tenant. Account creation is refused while
 * mail recovery is off or paused, so no account is started that the bot cannot
 * verify. Playbook tickets keep their own reviewed account policy.
 */
export async function isWorkdayAccountAutomationAllowed(ticket: {
  queueLane: string | null | undefined; portalAccessId?: string | null; playbookRequired?: boolean | null;
  jobUrl: string; policyOrigin: string; policyPortal: string; accountEmail: string | null;
}): Promise<boolean> {
  if (!workdayAccountsEnabled() || process.env.ACCOUNT_RECOVERY_ENABLED !== "true") return false;
  if (ticket.queueLane !== "ai_apply" || ticket.portalAccessId || ticket.playbookRequired === true ||
      !ticket.accountEmail || ticket.policyPortal !== "workday" || !isWorkdayTenantOrigin(ticket.policyOrigin)) return false;
  try {
    if (new URL(ticket.jobUrl).origin !== ticket.policyOrigin) return false;
  } catch {
    return false;
  }
  return isAutomationEffective("account_recovery");
}
