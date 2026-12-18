import type { Browser, HTTPResponse } from "@cloudflare/puppeteer";
import {
  isSupportedRecheckOrigin, RECHECK_DEFAULT_RATE_LIMIT_SECONDS, RECHECK_MAX_RATE_LIMIT_SECONDS,
  RECHECK_MIN_RATE_LIMIT_SECONDS, type RecheckMode,
} from "./jobEasyApplyRecheckService";

type Platform = "linkedin" | "indeed" | "glassdoor" | "simplyhired";
type Observation = { mode: RecheckMode; reason: string; retryAfterSeconds?: number; destinationUrl?: string; observationMethod?: string };

function parseExactPosting(postingUrl: string, postingKey: string, origins: readonly string[]) {
  if (postingUrl.length > 2048) return;
  let url: URL;
  try { url = new URL(postingUrl); } catch { return; }
  if (url.href !== postingUrl || url.username || url.password || url.hash ||
      !isSupportedRecheckOrigin(url.origin) || !origins.includes(url.origin)) return;
  const [platform, id, ...rest] = postingKey.split(":");
  if (rest.length || !id) return;
  if (platform === "linkedin" && url.origin === "https://www.linkedin.com" && /^[0-9]{1,20}$/.test(id) &&
    url.pathname === `/jobs/view/${id}/` && !url.search) return { url, platform } as const;
  if (platform === "indeed" && /(?:^|\.)indeed\.(?:com|co\.uk|ca|co\.in|com\.au)$/.test(url.hostname) &&
    url.pathname === "/viewjob" && /^[a-f0-9]{16}$/.test(id) && url.search === `?jk=${id}`) return { url, platform } as const;
  if (platform === "glassdoor" && /(?:^|\.)glassdoor\.(?:com|co\.uk|ca|co\.in|com\.au)$/.test(url.hostname) &&
    /^\/job-listing\/[^/]+\/?$/.test(url.pathname) && /^[0-9]{1,20}$/.test(id) &&
    url.search === `?jl=${id}`) return { url, platform } as const;
  if (platform === "simplyhired" && /^(?:www\.)?simplyhired\.com$/.test(url.hostname) &&
    /^[A-Za-z0-9_-]{54}$/.test(id) && [`/job/${id}`, `/job/${id}/`].includes(url.pathname) && !url.search) return { url, platform } as const;
}

// Executes in the anonymous Chromium document with page scripts disabled.
// The scopes and positive signals mirror the standalone verifier's supported
// public layouts. An unfamiliar or competing control is evidence of neither route.
export function inspectScheduledPostingDom(platform: Platform): Observation {
  const unknown = (reason: string): Observation => ({ mode: "unknown", reason });
  const excluded = "aside,nav,footer,form,dialog,[role='complementary'],[role='navigation'],[role='dialog'],[inert]";
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility === "visible" &&
      !element.closest("[hidden],[aria-hidden='true'],[inert]");
  };
  const normalized = (text: string) => text.replace(/\s+/g, " ").trim();
  const accessibleName = (element: HTMLElement) => {
    const labels = element.getAttribute("aria-labelledby")?.trim().split(/\s+/)
      .map(id => document.getElementById(id)?.textContent ?? "").join(" ");
    return normalized(labels || element.getAttribute("aria-label") || element.innerText || "");
  };
  const headings = "h1,h2,h3,h4,h5,h6,[role='heading']";
  const challenge = /^(?:verify (?:that )?you(?: are|'re) (?:a )?human|are you (?:a )?human|checking your browser|just a moment|security verification)[.?!…]*$/i;
  if (Array.from(document.querySelectorAll<HTMLElement>(headings)).some(el => visible(el) && challenge.test(accessibleName(el))) ||
      Array.from(document.querySelectorAll("iframe[title*='captcha' i],iframe[src*='/recaptcha/' i],iframe[src*='/hcaptcha/' i]")).some(visible)) {
    return unknown("posting_human_verification_required");
  }
  const main = Array.from(document.querySelectorAll<HTMLElement>("main,[role='main']")).filter(visible);
  if (main.length !== 1) return unknown("posting_scope_unverified");
  const title = Array.from(main[0].querySelectorAll<HTMLElement>("h1,[role='heading'][aria-level='1']"))
    .filter(el => visible(el) && !el.closest(excluded));
  const primarySelector = "section[aria-label='Primary content'],[role='region'][aria-label='Primary content']";
  const primary = platform === "linkedin" ? Array.from(main[0].querySelectorAll<HTMLElement>(primarySelector)).filter(visible) : [];
  const prefixOnly = primary.length === 1;
  let scope: HTMLElement | null = main[0];
  const regionSelector = "section,article,[role='region']";
  if (prefixOnly) scope = primary[0];
  else if (primary.length > 1 || title.length !== 1) return unknown("posting_scope_unverified");
  else if (platform === "linkedin") {
    scope = title[0].closest("header,section,article,.job-details-jobs-unified-top-card__container--two-pane,.jobs-unified-top-card,.top-card-layout");
    if (!scope || !main[0].contains(scope)) return unknown("posting_scope_unverified");
  } else {
    const section = title[0].closest<HTMLElement>(regionSelector);
    if (section && main[0].contains(section)) scope = section;
  }

  const subsection = prefixOnly ? Array.from(scope.querySelectorAll(headings)).find(el =>
    visible(el) && !el.closest(excluded) && el.closest("[role='region'],section[aria-label],section[aria-labelledby]") === scope) : undefined;
  const owned = (element: Element) => visible(element) && !element.closest(excluded) && (!prefixOnly ||
    (element.closest("[role='region'],section[aria-label],section[aria-labelledby]") === scope &&
      (!subsection || !!(element.compareDocumentPosition(subsection) & Node.DOCUMENT_POSITION_FOLLOWING))));
  const hasText = (label: RegExp) => Array.from(scope.querySelectorAll<HTMLElement>("span,div,p,strong,label"))
    .some(el => owned(el) && label.test(normalized(el.innerText ?? "")));
  const applyName = /^(?:(?:easy apply|apply)(?:\s|$)|easily apply$|quick apply$|sign in to apply$)/i;
  const controls = Array.from(scope.querySelectorAll<HTMLElement>("button,a[href],[role='button'],[role='link']"))
    .filter(el => owned(el) && applyName.test(accessibleName(el)));
  const closed = /^(?:This job (?:has expired|is no longer available)|No longer accepting applications)[.!]?$/i;
  if (hasText(closed)) return controls.length ? unknown("apply_controls_ambiguous") : { mode: "closed", reason: "posting_closed" };
  const guestApply = (element: HTMLElement) => element instanceof HTMLButtonElement && !element.form &&
    !element.matches(":disabled,[aria-disabled='true']") &&
    /^apply(?: now| to .{1,200})?$/i.test(accessibleName(element)) &&
    !!element.querySelector("[data-svg-class-name~='apply-button__offsite-apply-icon-svg']");
  if (platform === "linkedin" && !prefixOnly && controls.length >= 1 && controls.length <= 2 && controls.every(guestApply)) {
    return { mode: "external", reason: "external_apply_link" };
  }
  if (controls.length !== 1) return unknown(controls.length ? "apply_controls_ambiguous" : "apply_control_missing");
  const control = controls[0];
  const label = accessibleName(control);
  if (control.matches(":disabled,[aria-disabled='true']")) return unknown("apply_control_disabled");
  if (/^sign in to apply$/i.test(label)) return unknown("job_board_sign_in_required");
  const button = control instanceof HTMLButtonElement && control.type === "button" && !control.form &&
    !/\b(?:submit|send application)\b/i.test(control.textContent ?? "");
  const link = control instanceof HTMLAnchorElement && !control.hasAttribute("download") &&
    (!control.target || ["_blank", "_self"].includes(control.target)) ? control : undefined;
  const linkDestination = () => {
    if (!link) return;
    try {
      let target = new URL(link.href);
      if (platform === "linkedin" && target.origin === location.origin && target.pathname === "/safety/go/") {
        if (target.username || target.password) return;
        const values = target.searchParams.getAll("url");
        if (values.length !== 1 || !/^https:\/\//i.test(values[0]) || /[\\\p{Cc}]/u.test(values[0])) return;
        target = new URL(values[0]);
      }
      const host = target.hostname.toLowerCase();
      if (target.protocol === "https:" && !target.username && !target.password && !target.port &&
          host !== "localhost" && !host.startsWith("[") && !host.endsWith(".local") && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return target;
    } catch { return; }
  };
  const external = /^apply on (?:the )?(?:company|employer) (?:web)?site$/i.test(label);
  const nativeForms = Array.from(main[0].querySelectorAll<HTMLFormElement>("form")).filter(form => {
    if (!visible(form) || form.closest("nav,aside,footer,[role='navigation'],[role='complementary'],[role='dialog']")) return false;
    let action: URL;
    try { action = new URL(form.action || location.href); } catch { return false; }
    if (action.origin !== location.origin || action.username || action.password) return false;
    const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"))
      .map(field => [field.name, field.autocomplete, field.getAttribute("aria-label"),
        Array.from(field.labels ?? []).map(label => label.innerText).join(" ")].join(" ").toLowerCase());
    return fields.some(label => /resume|cv|email|phone|first.?name|last.?name|application question/.test(label)) ||
      !!form.querySelector("input[type='file']");
  });
  const verifiedNativeForm = nativeForms.length === 1;
  const native: Observation = { mode: "native", reason: "verified_native_form_on_posting", observationMethod: "verified_native_form_on_posting" };
  if (platform === "linkedin") {
    const offsite = hasText(/^responses managed off linkedin$/i);
    const destination = linkDestination();
    const directEmployerLink = destination && !/(^|\.)linkedin\.com$/i.test(destination.hostname);
    if ((prefixOnly ? external && offsite && !!link : /^apply(?: now| to .{1,200})?$/i.test(label) || external) &&
        (directEmployerLink || (external && (button || link)))) {
      return { mode: "external", reason: directEmployerLink ? "external_apply_link" : "external_apply_marker",
        destinationUrl: destination?.href, observationMethod: "route_unresolved" };
    }
    if (!offsite && button && (prefixOnly ? /^easy apply to this job$/i : /^easy apply(?: (?:to|for) [^\p{Cc}\p{Cf}]{1,200})?$/iu).test(label)) {
      if (prefixOnly && Array.from(scope.querySelectorAll("button[type='button']")).filter(el =>
        owned(el) && /^(?:save|unsave) the job$/i.test(accessibleName(el as HTMLElement))).length !== 1) {
        return unknown("posting_scope_unverified");
      }
      return verifiedNativeForm ? native : unknown("native_application_form_unverified");
    }
  } else if (platform === "simplyhired") {
    return unknown(/^quick apply$/i.test(label) ? "quick_apply_destination_unverified" : "insufficient_route_evidence");
  } else {
    if (external) return { mode: "external", reason: "external_apply_marker" };
    if (platform === "indeed" && ((/^apply with indeed$/i.test(label) && linkDestination()?.origin === "https://smartapply.indeed.com") ||
      (button && /^apply now$/i.test(label) && hasText(/^easily apply$/i)))) return verifiedNativeForm ? native : unknown("native_application_form_unverified");
    if (platform === "glassdoor" && button && /^easy apply$/i.test(label)) return verifiedNativeForm ? native : unknown("native_application_form_unverified");
  }
  return unknown("insufficient_route_evidence");
}

function unpackHttpObservation(status: number, retryAfter: string | undefined): Observation | undefined {
  if (status === 404 || status === 410) return { mode: "closed", reason: "posting_unavailable" };
  if (status === 429) {
    const seconds = /^\d+$/.test(retryAfter ?? "") ? Number(retryAfter) : (Date.parse(retryAfter ?? "") - Date.now()) / 1000;
    return { mode: "unknown", reason: "posting_rate_limited", retryAfterSeconds: Number.isFinite(seconds)
      ? Math.min(RECHECK_MAX_RATE_LIMIT_SECONDS, Math.max(RECHECK_MIN_RATE_LIMIT_SECONDS, Math.ceil(seconds)))
      : RECHECK_DEFAULT_RATE_LIMIT_SECONDS };
  }
  if (status >= 300 && status < 400) return { mode: "unknown", reason: "posting_redirect_blocked" };
  if (status === 401) return { mode: "unknown", reason: "posting_sign_in_required" };
  if (status === 403) return { mode: "unknown", reason: "posting_access_denied" };
  if (status < 200 || status >= 300) return { mode: "unknown", reason: "posting_request_failed" };
}

export async function inspectScheduledEasyApplyPosting(browser: Browser, postingUrl: string, postingKey: string,
  origins: readonly string[]): Promise<Observation> {
  const posting = parseExactPosting(postingUrl, postingKey, origins);
  if (!posting) return { mode: "unknown", reason: "posting_not_approved" };
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    let firstGet = false;
    page.on("request", async request => {
      if (firstGet || request.method() !== "GET" || request.url() !== postingUrl ||
        !request.isNavigationRequest() || request.frame() !== page.mainFrame()) return request.abort();
      firstGet = true;
      return request.continue();
    });
    let firstResponse: HTTPResponse | undefined;
    page.on("response", response => { if (!firstResponse && response.url() === postingUrl) firstResponse = response; });
    const response = await page.goto(postingUrl, { waitUntil: "domcontentloaded", timeout: 9000 }).catch(() => null);
    const observed = firstResponse ?? response;
    if (!observed) return { mode: "unknown", reason: "posting_request_failed" };
    const http = unpackHttpObservation(observed.status(), observed.headers()["retry-after"]);
    if (http) return http;
    if (!firstGet || page.url() !== postingUrl) return { mode: "unknown", reason: "unexpected_navigation" };
    return await page.evaluate(inspectScheduledPostingDom, posting.platform);
  } finally {
    await context.close();
  }
}
