import { isAutomationEffective } from "@/server/services/automationControls";

/**
 * Sites other than Workday where the worker may create, verify and sign in to a
 * candidate's own employer account. Each site is switched on by name in
 * AI_APPLY_EMPLOYER_ACCOUNT_SITES (comma separated, for example "icims").
 * CAPTCHA, SMS and authenticator screens still stop for a person, terms still
 * need their own switch and candidate authorization, and nothing here permits a
 * final application submission.
 */
const siteHosts = {
  // One employer label, then iCIMS's own domain. Its shared hosts are no employer.
  icims: /^(?!(?:www|login|api|community|developer|care)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.icims\.com$/,
  ultipro: /^recruiting2?\.ultipro\.com$/,
  adp: /^workforcenow\.adp\.com$/,
} as const;
export type EmployerAccountSite = keyof typeof siteHosts;
const isSite = (value: unknown): value is EmployerAccountSite =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(siteHosts, value);

export const employerAccountSiteMatchesHost = (site: EmployerAccountSite, hostname: string) => siteHosts[site].test(hostname);

/** An unknown name turns the whole list off, so a typo never half-enables it. */
export function enabledEmployerAccountSites(): EmployerAccountSite[] {
  const names = (process.env.AI_APPLY_EMPLOYER_ACCOUNT_SITES ?? "").split(",").map(name => name.trim()).filter(Boolean);
  return names.every(isSite) ? [...new Set(names as EmployerAccountSite[])] : [];
}

/** The enabled site that owns this exact HTTPS origin, or null. */
export function employerAccountSiteForOrigin(value: unknown): EmployerAccountSite | null {
  if (typeof value !== "string" || value.length > 253) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || value !== url.origin || url.port) return null;
    return enabledEmployerAccountSites().find(site => employerAccountSiteMatchesHost(site, url.hostname)) ?? null;
  } catch {
    return null;
  }
}

/**
 * The site whose account steps the worker holding this ticket may run, or null.
 * Refused while mail recovery is off or paused, so no account is started that
 * the bot cannot verify. Playbook tickets keep their own reviewed account policy.
 */
export async function employerAccountSiteAllowed(ticket: {
  queueLane: string | null | undefined; portalAccessId?: string | null; playbookRequired?: boolean | null;
  jobUrl: string; policyOrigin: string; policyPortal: string; accountEmail: string | null;
}): Promise<EmployerAccountSite | null> {
  const site = employerAccountSiteForOrigin(ticket.policyOrigin);
  if (!site || site !== ticket.policyPortal || process.env.ACCOUNT_RECOVERY_ENABLED !== "true" ||
      ticket.queueLane !== "ai_apply" || ticket.portalAccessId || ticket.playbookRequired === true || !ticket.accountEmail) return null;
  try {
    if (new URL(ticket.jobUrl).origin !== ticket.policyOrigin) return null;
  } catch {
    return null;
  }
  return await isAutomationEffective("account_recovery") ? site : null;
}
