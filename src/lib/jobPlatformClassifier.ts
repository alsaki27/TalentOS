import registryData from "./jobPlatformRegistry.data.json";

export type JobPlatform = {
  key: string;
  label: string;
  kind: string;
  domains: string[];
  tier: string;
};

export const JOB_PLATFORM_CLASSIFIER_VERSION = "job-platform-v1";
export const JOB_PLATFORM_REGISTRY: JobPlatform[] = registryData.rules as JobPlatform[];
const byKey = new Map(JOB_PLATFORM_REGISTRY.map((item) => [item.key, item]));
const fallbackIds = new Set([
  "unclassified_site", "no_url", "invalid_url", "non_job_link", "internal_interview", "internal_qa",
]);

export type PlatformStatus = "known" | "unknown" | "review" | "fallback";
export type PlatformSource = "classified" | "manual_override" | "fallback";

export interface PlatformEvidence {
  classifier_version: string;
  basis: "url_domain" | "apply_url_host" | "posting_host_only" | "listing_tag" | "fallback";
  host?: string;
  matched_domain?: string;
  listing_tag?: string;
  reason?: string;
}

export interface PlatformClassification {
  listingPlatformId: string;
  applicationPlatformId: string | null;
  listingPlatformSource: PlatformSource;
  listingPlatformStatus: PlatformStatus;
  listingPlatformEvidence: PlatformEvidence;
  applicationPlatformEvidence: PlatformEvidence | null;
  applicationPlatformStatus: "hint" | "posting_host_only" | "unclassified" | "none";
}

function hostOf(value: string): { host: string | null; invalid: boolean } {
  try {
    const trimmed = value.trim();
    const authority = /^https?:\/\/([^/?#]+)/i.exec(trimmed)?.[1];
    if (!authority || !/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(authority)) return { host: null, invalid: true };
    const port = authority.includes(":") ? Number(authority.slice(authority.lastIndexOf(":") + 1)) : null;
    if (port !== null && (port < 1 || port > 65535)) return { host: null, invalid: true };
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return { host: null, invalid: true };
    if (url.username || url.password || url.hostname.endsWith(".")) return { host: null, invalid: true };
    return { host: url.hostname.toLowerCase().replace(/^www\./, ""), invalid: false };
  } catch {
    return { host: null, invalid: true };
  }
}

function platformForHost(host: string): { platform: JobPlatform; domain: string } | null {
  const candidates = JOB_PLATFORM_REGISTRY.flatMap((platform) => platform.domains.map((domain) => ({ platform, domain })))
    .sort((a, b) => b.domain.length - a.domain.length);
  return candidates.find(({ domain }) => host === domain || host.endsWith(`.${domain}`)) ?? null;
}

function tagKey(tag: string | null | undefined): string {
  return (tag ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function tagPlatform(tag: string | null | undefined): JobPlatform | null {
  const key = tagKey(tag);
  if (!key) return null;
  const aliases: Record<string, string> = {
    actalentservices: "actalent",
    broadstaffglobal: "broadstaff",
    hiringcafe: "hiring_cafe",
  };
  if (aliases[key] && byKey.has(aliases[key])) return byKey.get(aliases[key])!;
  const direct = byKey.get(key);
  if (direct) return direct;
  return JOB_PLATFORM_REGISTRY.find((item) => tagKey(item.label) === key) ?? null;
}

function nonJobLink(host: string): boolean {
  return /(^|\.)(calendar\.google\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com|calendly\.com|mailto\.com)$/.test(host);
}

function classifyListing(sourceUrl: string | null | undefined, applyUrl: string | null | undefined, listingTag: string | null | undefined) {
  const tag = tagPlatform(listingTag);
  const normalizedTag = tagKey(listingTag);
  if (tag && fallbackIds.has(tag.key)) {
    return { id: tag.key, status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, listing_tag: normalizedTag, reason: tag.key } };
  }

  const rawUrl = (sourceUrl ?? "").trim();
  if (rawUrl) {
    const parsed = hostOf(rawUrl);
    if (parsed.invalid) return { id: "invalid_url", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, reason: "invalid_url" } };
    if (parsed.host && nonJobLink(parsed.host)) return { id: "non_job_link", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: parsed.host, reason: "non_job_link" } };
    if (parsed.host) {
      const match = platformForHost(parsed.host);
      if (match) return { id: match.platform.key, status: "known" as PlatformStatus, source: "classified" as PlatformSource,
        evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "url_domain" as const, host: parsed.host, matched_domain: match.domain } };
    }
  }

  // Explicit source markers take precedence over an application destination.
  if (tag && !fallbackIds.has(tag.key)) return { id: tag.key, status: "known" as PlatformStatus, source: "classified" as PlatformSource,
    evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "listing_tag" as const, listing_tag: normalizedTag } };

  if (tagKey(listingTag).includes("interview")) return { id: "internal_interview", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
    evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, listing_tag: normalizedTag, reason: "internal_interview" } };
  if (/\bqa\b|quality assurance/.test((listingTag ?? "").toLowerCase())) return { id: "internal_qa", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
    evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, listing_tag: normalizedTag, reason: "internal_qa" } };
  const rawApplyUrl = (applyUrl ?? "").trim();
  if (rawApplyUrl) {
    const parsed = hostOf(rawApplyUrl);
    if (parsed.invalid) return { id: "invalid_url", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, reason: "invalid_url" } };
    if (parsed.host && nonJobLink(parsed.host)) return { id: "non_job_link", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: parsed.host, reason: "non_job_link" } };
    const match = parsed.host ? platformForHost(parsed.host) : null;
    if (match) return { id: match.platform.key, status: "known" as PlatformStatus, source: "classified" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "apply_url_host" as const, host: parsed.host!, matched_domain: match.domain } };
    return { id: "unclassified_site", status: "review" as PlatformStatus, source: "fallback" as PlatformSource,
      evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: parsed.host ?? undefined, reason: "unclassified_site" } };
  }
  if (!rawUrl) return { id: "no_url", status: "fallback" as PlatformStatus, source: "fallback" as PlatformSource,
    evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, reason: "no_url" } };
  return { id: "unclassified_site", status: "review" as PlatformStatus, source: "fallback" as PlatformSource,
    evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: hostOf(rawUrl).host ?? undefined, reason: "unclassified_site" } };
}

function classifyApplication(url: string | null | undefined, sourceUrl: string | null | undefined) {
  const rawUrl = (url ?? "").trim();
  if (!rawUrl) {
    const source = (sourceUrl ?? "").trim();
    if (!source) return { id: null, evidence: null, postingHostOnly: false, unclassified: false };
    const parsedSource = hostOf(source);
    const match = parsedSource.host ? platformForHost(parsedSource.host) : null;
    if (match) return { id: match.platform.key, evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "posting_host_only" as const, host: parsedSource.host!, matched_domain: match.domain }, postingHostOnly: true, unclassified: false };
    return { id: null, evidence: null, postingHostOnly: false, unclassified: false };
  }
  const parsed = hostOf(rawUrl);
  if (parsed.invalid) return { id: null, evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, reason: "invalid_application_url" }, postingHostOnly: false, unclassified: true };
  if (parsed.host && nonJobLink(parsed.host)) return { id: null, evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: parsed.host, reason: "non_job_link" }, postingHostOnly: false, unclassified: true };
  const match = parsed.host ? platformForHost(parsed.host) : null;
  return match
    ? { id: match.platform.key, evidence: { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "url_domain" as const, host: parsed.host!, matched_domain: match.domain }, postingHostOnly: false, unclassified: false }
    : { id: null, evidence: parsed.host ? { classifier_version: JOB_PLATFORM_CLASSIFIER_VERSION, basis: "fallback" as const, host: parsed.host, reason: "unclassified_application_site" } : null, postingHostOnly: false, unclassified: true };
}

export function classifyJobPlatforms(input: {
  sourceUrl?: string | null;
  applyUrl?: string | null;
  listingTag?: string | null;
}): PlatformClassification {
  const listing = classifyListing(input.sourceUrl, input.applyUrl, input.listingTag);
  const application = classifyApplication(input.applyUrl, input.sourceUrl);
  const applicationStatus = application.postingHostOnly ? "posting_host_only" : application.id ? "hint" : application.unclassified ? "unclassified" : "none";
  return {
    listingPlatformId: listing.id,
    applicationPlatformId: application.id,
    listingPlatformSource: listing.source,
    listingPlatformStatus: listing.status,
    listingPlatformEvidence: listing.evidence,
    applicationPlatformEvidence: application.evidence,
    applicationPlatformStatus: applicationStatus,
  };
}

export function isKnownJobPlatform(id: unknown): id is string {
  return typeof id === "string" && byKey.has(id);
}
