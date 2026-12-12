/**
 * Conservative host check for LinkedIn and Indeed account/job flows.
 * Match complete DNS labels so country TLDs and arbitrary subdomains are
 * blocked while lookalike hosts such as `notindeed.example` remain allowed.
 */
export function isExcludedLinkedInOrIndeedHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized || normalized.length > 253 || !/^[a-z0-9.-]+$/.test(normalized) || normalized.includes("..")) return false;
  return normalized.split(".").some((label) => label === "linkedin" || label === "indeed");
}
