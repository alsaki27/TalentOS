import type { AgentGuardResult, AgentParseResult } from "./runAiApplyAgent";
import { isExcludedLinkedInOrIndeedHost } from "./excludedPortals";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Agent } from "undici";
import ipaddr from "ipaddr.js";

export type DestinationAtsFamily = "greenhouse" | "lever" | "ashby" | "workday" | "paycom" | "paylocity" | "employer";

export interface DestinationCandidate {
  candidateId: string;
  url: string;
  host: string;
  atsFamily: DestinationAtsFamily;
  label: string;
}

export interface DestinationResolverInput {
  sourceUrl: string;
  redirectChain: string[];
  pageHtml: string;
  approvedEmployerDomains: string[];
}

export interface DestinationResolverOutput {
  candidateIndex: number;
  confidence: number;
  reason: "apply_link" | "employer_redirect";
}

export interface DestinationResolution {
  status: "resolved" | "ambiguous" | "unresolved";
  method: "redirect" | "anchor" | "page_data" | "model" | "none";
  candidates: DestinationCandidate[];
  selected: DestinationCandidate | null;
  /** Fixed, redacted reason code for diagnosing an abstention; never contains page data or URLs. */
  diagnostic?: DestinationDiagnostic;
}

export type DestinationDiagnostic =
  | "invalid_source"
  | "unsupported_source"
  | "redirect_loop"
  | "redirect_limit"
  | "redirect_missing_location"
  | "malformed_redirect"
  | "unsafe_redirect"
  | "unrecognized_redirect_host"
  | "transport_error"
  | "http_error"
  | "non_html_response"
  | "response_too_large"
  | "response_body_error"
  | "invalid_snapshot"
  | "multiple_apply_candidates"
  | "no_apply_candidate"
  | "posting_expired";

export type DestinationFetch = (url: string, init: RequestInit) => Promise<Response>;

const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 256_000;
const AGGREGATOR_ROOTS = ["hiring.cafe", "hiringcafe.com", "jobleads.com", "jobright.ai", "simplify.jobs"];
const ATS_ROOTS: ReadonlyArray<[DestinationAtsFamily, readonly string[]]> = [
  ["greenhouse", ["greenhouse.io"]],
  ["lever", ["lever.co"]],
  ["ashby", ["ashbyhq.com"]],
  ["workday", ["myworkdayjobs.com", "myworkdaysite.com"]],
  ["paycom", ["paycomonline.net"]],
  ["paylocity", ["paylocity.com"]],
];

export function isDestinationResolverAggregatorSource(value: string): boolean {
  const source = parsePublicHttps(value);
  return Boolean(source && AGGREGATOR_ROOTS.some(root => isHostOrSubdomain(source.hostname.toLowerCase(), root)));
}

/** Fetch allowlisted public aggregator pages and follow bounded HTTPS redirects manually. */
export async function fetchDestinationSnapshot(
  sourceUrl: string,
  approvedEmployerDomains: string[],
  fetchImpl: DestinationFetch = fetch,
): Promise<DestinationResolution> {
  const source = parsePublicHttps(sourceUrl);
  if (!source) return emptyResolution("invalid_source");
  const directFamily = classifyDestination(source.hostname, approvedEmployerDomains);
  if (directFamily) {
    const selected = candidate(source.href, source.hostname, directFamily, "Application destination", 0);
    return { status: "resolved", method: "redirect", candidates: [selected], selected };
  }
  if (!AGGREGATOR_ROOTS.some(root => isHostOrSubdomain(source.hostname.toLowerCase(), root))) return emptyResolution("unsupported_source");

  const visited = new Set<string>();
  let current = source;
  const redirectChain: string[] = [];
  let html = "";
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const identity = `${current.origin}${current.pathname}`;
    if (visited.has(identity)) return emptyResolution("redirect_loop");
    visited.add(identity);
    let response: Response;
    try {
      response = await (fetchImpl === fetch ? fetchPinnedPublic(current.href, {
        method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000),
        headers: { accept: "text/html,application/xhtml+xml;q=0.9" },
      }) : fetchImpl(current.href, {
        method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000),
        headers: { accept: "text/html,application/xhtml+xml;q=0.9" },
      }));
    } catch { return emptyResolution("transport_error"); }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (hop === MAX_REDIRECTS) return emptyResolution("redirect_limit");
      const location = response.headers.get("location");
      if (!location) return emptyResolution("redirect_missing_location");
      let next: URL;
      try { next = new URL(location, current); } catch { return emptyResolution("malformed_redirect"); }
      const safe = parsePublicHttps(next.href);
      if (!safe) return emptyResolution("unsafe_redirect");
      const family = classifyDestination(safe.hostname, approvedEmployerDomains);
      const aggregator = AGGREGATOR_ROOTS.some(root => isHostOrSubdomain(safe.hostname.toLowerCase(), root));
      if (!family && !aggregator) return emptyResolution("unrecognized_redirect_host");
      redirectChain.push(safe.href);
      if (family) return resolveDestinationSnapshot({ sourceUrl: source.href, redirectChain, pageHtml: "", approvedEmployerDomains });
      current = safe;
      continue;
    }
    if (!response.ok) return emptyResolution("http_error");
    if (!/^text\/html(?:;|$)/i.test(response.headers.get("content-type") ?? "")) return emptyResolution("non_html_response");
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_HTML_BYTES) return emptyResolution("response_too_large");
    try { html = await readBodyLimited(response, MAX_HTML_BYTES); } catch { return emptyResolution("response_body_error"); }
    break;
  }
  return resolveDestinationSnapshot({ sourceUrl: source.href, redirectChain, pageHtml: html, approvedEmployerDomains });
}

/**
 * Resolve only from a caller-provided, bounded page snapshot and redirect chain.
 * This function never fetches the network. Callers must obtain snapshots through
 * the public-HTTPS fetch boundary and persist only the selected proposal.
 */
export function resolveDestinationSnapshot(input: DestinationResolverInput): DestinationResolution {
  const source = parsePublicHttps(input.sourceUrl);
  if (!source || input.redirectChain.length > MAX_REDIRECTS ||
      Buffer.byteLength(input.pageHtml, "utf8") > MAX_HTML_BYTES) return emptyResolution("invalid_snapshot");

  const chain = [source, ...input.redirectChain.map(parsePublicHttps)];
  if (chain.some((url) => !url)) return emptyResolution("invalid_snapshot");
  const parsed = chain as URL[];
  const visited = new Set<string>();
  for (const url of parsed) {
    const identity = `${url.origin}${url.pathname}`;
    if (visited.has(identity)) return emptyResolution("redirect_loop");
    visited.add(identity);
  }

  const finalUrl = parsed.at(-1)!;
  const finalFamily = classifyDestination(finalUrl.hostname, input.approvedEmployerDomains);
  if (parsed.length > 1 && finalFamily && !isExcludedLinkedInOrIndeedHost(finalUrl.hostname)) {
    return {
      status: "resolved", method: "redirect",
      candidates: [candidate(finalUrl.href, finalUrl.hostname, finalFamily, "Employer application destination", 0)],
      selected: candidate(finalUrl.href, finalUrl.hostname, finalFamily, "Employer application destination", 0),
    };
  }

  const sourceHost = source.hostname.toLowerCase();
  if (!AGGREGATOR_ROOTS.some((root) => isHostOrSubdomain(sourceHost, root))) return emptyResolution("unsupported_source");
  // A redirect to another page of the same site may show a different job.
  const listed = finalUrl.pathname === source.pathname ? readHiringCafeListing(input.pageHtml, finalUrl) : null;
  if (listed === "expired") return emptyResolution("posting_expired");
  if (listed) {
    const found = candidate(listed.url, listed.host, listed.atsFamily, "Employer application destination", 0);
    return { status: "resolved", method: "page_data", candidates: [found], selected: found };
  }
  const candidates = extractApplyCandidates(input.pageHtml, finalUrl, input.approvedEmployerDomains);
  if (candidates.length === 1) return { status: "resolved", method: "anchor", candidates, selected: candidates[0] };
  if (candidates.length > 1) return { status: "ambiguous", method: "none", candidates, selected: null, diagnostic: "multiple_apply_candidates" };
  return emptyResolution("no_apply_candidate");
}

export function destinationResolverInputForModel(resolution: DestinationResolution) {
  if (resolution.status !== "ambiguous" || resolution.candidates.length < 2 || resolution.candidates.length > 12) return null;
  return resolution.candidates.map(({ candidateId, host, atsFamily, label }) => ({ candidateId, host, atsFamily, label }));
}

export const DESTINATION_RESOLVER_SYSTEM = "Select the one link that most clearly opens the actual employer's job application. You may use only candidateIndex from the supplied list. Never choose a job board, aggregator, LinkedIn, or Indeed. If uncertain, return a low confidence choice; a human must approve every destination proposal.";

export const destinationResolverResponseSchema = {
  type: "object", additionalProperties: false,
  required: ["candidateIndex", "confidence", "reason"],
  properties: { candidateIndex: { type: "integer", minimum: 0, maximum: 11 },
    confidence: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string", enum: ["apply_link", "employer_redirect"] } },
};

export function parseDestinationResolverOutput(raw: string): AgentParseResult<DestinationResolverOutput> {
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || Object.keys(value).some((key) => !["candidateIndex", "confidence", "reason"].includes(key)) ||
        !Number.isSafeInteger(value.candidateIndex) || (value.candidateIndex as number) < 0 ||
        typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1 ||
        !["apply_link", "employer_redirect"].includes(String(value.reason))) return { error: "invalid_destination_selection" };
    return { candidateIndex: value.candidateIndex as number, confidence: value.confidence,
      reason: value.reason as DestinationResolverOutput["reason"] };
  } catch { return { error: "invalid_json" }; }
}

export function guardDestinationResolverOutput(
  output: DestinationResolverOutput,
  candidates: ReturnType<typeof destinationResolverInputForModel>,
): AgentGuardResult<DestinationResolverOutput> {
  if (!candidates || candidates.length < 2 || output.candidateIndex >= candidates.length ||
      !Number.isFinite(output.confidence) || output.confidence < 0 || output.confidence > 1) return { reject: "selection_out_of_bounds" };
  const selected = candidates[output.candidateIndex];
  if (!selected || isExcludedLinkedInOrIndeedHost(selected.host)) return { reject: "excluded_portal" };
  return output;
}

export function classifyDestination(hostname: string, approvedEmployerDomains: string[]): DestinationAtsFamily | null {
  const host = normalizeHost(hostname);
  if (!host || isExcludedLinkedInOrIndeedHost(host)) return null;
  for (const [family, roots] of ATS_ROOTS) if (roots.some((root) => isHostOrSubdomain(host, root))) return family;
  const approved = approvedEmployerDomains.map(normalizeHost).filter(Boolean);
  return approved.some((root) => isHostOrSubdomain(host, root)) ? "employer" : null;
}

// Hiring Cafe has no employer link in its markup. The page data names the job
// board and the employer's own job number. The page's apply redirect is never
// requested: robots.txt disallows it and it may count as an application click.
const HIRING_CAFE_BOARDS: Record<string, { atsFamily: DestinationAtsFamily; host: string; jobId: RegExp; path: (board: string, id: string) => string }> = {
  grnhse: { atsFamily: "greenhouse", host: "job-boards.greenhouse.io", jobId: /^[1-9][0-9]{0,17}$/, path: (board, id) => `/${board}/jobs/${id}` },
  lever: { atsFamily: "lever", host: "jobs.lever.co", jobId: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, path: (board, id) => `/${board}/${id}` },
  ashby: { atsFamily: "ashby", host: "jobs.ashbyhq.com", jobId: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, path: (board, id) => `/${board}/${id}` },
};

function readHiringCafeListing(html: string, page: URL): "expired" | { url: string; host: string; atsFamily: DestinationAtsFamily } | null {
  const pageHost = page.hostname.toLowerCase();
  if (!["hiring.cafe", "hiringcafe.com"].some(root => isHostOrSubdomain(pageHost, root))) return null;
  const data = html.match(/<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!data) return null;
  let job: unknown;
  try { job = (JSON.parse(data) as { props?: { pageProps?: { job?: unknown } } }).props?.pageProps?.job; } catch { return null; }
  if (!isRecord(job)) return null;
  if (job.is_expired === true) return "expired";
  const source = String(job.source);
  if (job.is_expired !== false || !Object.hasOwn(HIRING_CAFE_BOARDS, source)) return null;
  const board = HIRING_CAFE_BOARDS[source];
  const token = String(job.board_token);
  const [idSource, idToken, idNumber] = String(job.id).split("___");
  // Greenhouse listings leave original_source_id empty.
  const number = typeof job.original_source_id === "string" && job.original_source_id ? job.original_source_id
    : idSource === source && idToken === token ? idNumber ?? "" : "";
  // The stated apply host must agree: an employer that serves its own careers
  // site would send the built board link somewhere else.
  if (job.apply_host !== board.host || !/^[A-Za-z0-9_-]{1,100}$/.test(token) || !board.jobId.test(number)) return null;
  return { url: `https://${board.host}${board.path(token, number)}`, host: board.host, atsFamily: board.atsFamily };
}

function extractApplyCandidates(html: string, base: URL, approvedEmployerDomains: string[]): DestinationCandidate[] {
  const matches = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)].slice(0, 300);
  const candidates = new Map<string, DestinationCandidate>();
  for (const [, attrs, rawLabel] of matches) {
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawUrl = href?.[1] ?? href?.[2] ?? href?.[3];
    const label = decodeEntities(stripTags(rawLabel)).replace(/\s+/g, " ").trim().slice(0, 160);
    if (!rawUrl || !/\b(?:apply|apply now|apply on company|company careers)\b/i.test(label)) continue;
    let url: URL;
    try { url = new URL(decodeEntities(rawUrl.trim()), base); } catch { continue; }
    const safe = parsePublicHttps(url.href);
    const family = safe ? classifyDestination(safe.hostname, approvedEmployerDomains) : null;
    if (!safe || !family) continue;
    const key = `${safe.origin}${safe.pathname}`;
    if (!candidates.has(key)) candidates.set(key, candidate(safe.href, safe.hostname, family, label || "Apply", candidates.size));
  }
  return [...candidates.values()].slice(0, 12);
}

function candidate(url: string, host: string, atsFamily: DestinationAtsFamily, label: string, index: number): DestinationCandidate {
  return { candidateId: `destination_${index + 1}`, url: stripUrlNoise(url), host: normalizeHost(host), atsFamily, label };
}

function parsePublicHttps(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname ||
        isIP(url.hostname.replace(/^\[|\]$/g, "")) || isLocalOrPrivateHost(url.hostname)) return null;
    return url;
  } catch { return null; }
}

function stripUrlNoise(value: string): string {
  const url = new URL(value);
  url.search = "";
  url.hash = "";
  return url.href.slice(0, 2048);
}

function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
}

function isHostOrSubdomain(host: string, root: string): boolean { return host === root || host.endsWith(`.${root}`); }

function isLocalOrPrivateHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized.endsWith(".localhost") || normalized.endsWith(".local") ||
    /^(?:127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(normalized) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(normalized) || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd");
}

async function fetchPinnedPublic(url: string, init: RequestInit): Promise<Response> {
  // Cloudflare refuses a Worker's request to any private, loopback or internal
  // address, so the pin below is not needed there, and undici cannot load there.
  // The caller has already matched this host, on every hop, to an approved site.
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") return fetch(url, init);
  const hostname = new URL(url).hostname;
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => isPrivateAddress(item.address))) throw new Error("Aggregator DNS resolved to a non-public address.");
  // A top-level import took down every route on Cloudflare that reaches this
  // file, the agent dispatcher included. Outside Cloudflare a failure here is
  // one abstention: this never falls back to an unpinned fetch.
  const undici = await import("undici");
  const dispatcher: Agent = new undici.Agent({ connect: { lookup: (_host: string, options: any, callback: (...args: any[]) => void) => {
    if (options?.all) callback(null, addresses);
    else {
      const selected = addresses.find(item => options?.family === 0 || !options?.family || item.family === options.family);
      if (!selected) callback(new Error("No pinned public address for the requested family."));
      else callback(null, selected.address, selected.family);
    }
  } } });
  try {
    return await fetch(url, { ...init, dispatcher } as RequestInit & { dispatcher: Agent });
  } finally {
    await dispatcher.close();
  }
}

function isPrivateAddress(value: string): boolean {
  try {
    const parsed = ipaddr.parse(value);
    if (parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
      return isPrivateAddress((parsed as ipaddr.IPv6).toIPv4Address().toString());
    }
    return !["unicast"].includes(parsed.range());
  } catch { return true; }
}

async function readBodyLimited(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error("Aggregator page exceeded the byte limit.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function stripTags(value: string): string { return value.replace(/<[^>]*>/g, " "); }

function decodeEntities(value: string): string {
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
}

function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === "object" && !Array.isArray(value)); }

function emptyResolution(diagnostic: DestinationDiagnostic): DestinationResolution {
  return { status: "unresolved", method: "none", candidates: [], selected: null, diagnostic };
}
