export const EMBEDDED_GREENHOUSE_BEHAVIOR = "greenhouse_embedded_apply_v1";

const formlabs = "https://careers.formlabs.com";
const lucid = "https://lucidmotors.com";
const idPattern = "[1-9]\\d{0,19}";
const formlabsPosting = new RegExp(`^/job/(${idPattern})/apply/$`);
const lucidPosting = new RegExp(`^/careers/search/(${idPattern})$`);

export function embeddedGreenhouseScopeAllowed(origin: string, routePrefix: string) {
  if (origin === formlabs) return new RegExp(`^/job/${idPattern}/apply$`).test(routePrefix);
  if (origin === lucid) return new RegExp(`^/careers/search/${idPattern}$`).test(routePrefix);
  return false;
}

export function embeddedGreenhousePostingAllowed(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.href !== raw || url.username || url.password || url.hash) return false;
  const match = url.origin === formlabs ? formlabsPosting.exec(url.pathname) :
    url.origin === lucid ? lucidPosting.exec(url.pathname) : null;
  return !!match && url.search === `?gh_jid=${match[1]}`;
}

export function embeddedGreenhousePlaybookAllowed(input: {
  origin: string; routePrefix: string; behaviors: string[]; stepFingerprints: string[]; accountPolicy: string;
  jobUrl?: string;
}) {
  const approvedShape = embeddedGreenhouseScopeAllowed(input.origin,input.routePrefix) && input.accountPolicy === "human_only" &&
    input.behaviors.length === 2 && input.behaviors.includes("generic_form_inspect_v1") &&
    input.behaviors.includes(EMBEDDED_GREENHOUSE_BEHAVIOR) && input.stepFingerprints.length === 1 &&
    /^[a-f0-9]{64}$/.test(input.stepFingerprints[0]);
  if (!approvedShape || input.jobUrl === undefined) return approvedShape;
  if (!embeddedGreenhousePostingAllowed(input.jobUrl)) return false;
  const url = new URL(input.jobUrl);
  return url.origin === input.origin && url.pathname.replace(/\/$/,"") === input.routePrefix;
}
