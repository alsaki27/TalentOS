// Portal access contract v1. Keep this module and the shared fixtures identical
// in TalentOS and talent-os-ai. A URL, profile or supported adapter is never a grant.
const inspection = ['request', 'discovery', 'navigate', 'redirect', 'frame'] as const;
const preparation = [
  'request', 'claim', 'navigate', 'redirect', 'frame', 'facts', 'resume',
  'capture', 'prepare', 'upload', 'account', 'proof',
] as const;
export type PortalOperation = (typeof inspection)[number] | (typeof preparation)[number];
export type PortalDecision = {
  decision: 'allow' | 'deny';
  reason: 'permitted' | 'human_only' | 'unsafe_url' | 'permission_missing' | 'expired' |
    'scope_changed' | 'not_granted' | 'paused' | 'incompatible' | 'unverified' | 'sensitive';
  policyVersion: number | null;
  scope: 'inspection' | 'preparation' | null;
  expiresAt: number | null;
};

const deny = (reason: PortalDecision['reason']): PortalDecision =>
  ({ decision: 'deny', reason, policyVersion: null, scope: null, expiresAt: null });
const record = (v: unknown): v is Record<string,unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const label = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);

// An exact grant is still required for every host outside these families.
export const restrictedBoardPattern =
  '(^|[.])(linkedin|licdn|lnkd|indeed|indeedapply|indeedjobs|indeedcdn|indeedmail|glassdoor|glassdoorjobs|glassdoorcdn|gldr)([.]|$)';
const board = new RegExp(restrictedBoardPattern, 'i');
const reserved = /(^|\.)(localhost|local|home|internal|lan|corp|invalid|test|example|onion|arpa|skarion\.com)$/i;
export function portalDestination(raw: unknown): 'human_only' | 'unsafe_url' | 'employer' {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\p{Cc}\p{Cf}#\\]/u.test(raw)) return 'unsafe_url';
  try {
    const u = new URL(raw);
    if (board.test(u.hostname)) return 'human_only';
    if (u.href !== raw || u.protocol !== 'https:' || u.username || u.password || u.port ||
        u.pathname === '/' || u.origin.length > 253 || reserved.test(u.hostname) ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname) ||
        /%(?:2f|5c|2e|00|0d|0a|25)/i.test(u.pathname)) return 'unsafe_url';
    return 'employer';
  } catch { return 'unsafe_url'; }
}

// Board links are evidence only. This classifier never resolves a redirect.
export type BoardPath = 'employer' | 'review' | 'closed' | 'linkedin_human_only' | 'indeed_human_only' | 'glassdoor_human_only';
export function scopedBoardPath(source: string, key: string|null, kind: string|null,
  verified: boolean, destination: string|null): BoardPath | null {
  let u: URL;
  try { u = new URL(source); } catch { return 'review'; }
  const host = u.hostname;
  const linkedin = /(^|\.)(linkedin|licdn|lnkd)(\.|$)/i.test(host);
  const indeed = /(^|\.)(indeed|indeedapply|indeedjobs|indeedmail|indeedcdn)(\.|$)/i.test(host);
  const glassdoor = /(^|\.)(glassdoor|glassdoorjobs|glassdoorcdn|gldr)(\.|$)/i.test(host);
  if (!linkedin && !indeed && !glassdoor) return key && /^(linkedin|indeed|glassdoor):/.test(key) ? 'review' : null;
  if (kind === 'closed') return 'closed';
  if (u.protocol !== 'https:' || u.href !== source || u.username || u.password || u.port || u.hash ||
      !verified || !key) return 'review';
  if (glassdoor) {
    const ids=u.searchParams.getAll('jl');
    if (!/^([a-z]{2,3}\.)?glassdoor\.(com|co\.uk|ca|co\.in|com\.au)$/.test(host) ||
        !/^\/job-listing\/[^/]+\/?$/.test(u.pathname) || ids.length!==1 ||
        Array.from(u.searchParams.keys()).filter(k=>k.toLowerCase()==='jl').length!==1 ||
        !/[?&]jl=[0-9]{1,20}(?:&|$)/.test(u.search) || key!=='glassdoor:'+ids[0]) return 'review';
    if (kind==='board_native' && !destination) return 'glassdoor_human_only';
    if (kind!=='external' || !destination) return 'review';
    try {
      const target=new URL(destination);
      if (target.protocol==='https:' && !target.username && !target.password && !target.port &&
          !target.hash && /(^|\.)(indeed|indeedapply|indeedjobs)(\.|$)/.test(target.hostname)) return 'indeed_human_only';
    } catch { return 'review'; }
    return portalDestination(destination)==='employer' ? 'employer' : 'review';
  }
  if (indeed) {
    const ids = u.searchParams.getAll('jk');
    if (!/^([a-z]{2,3}\.)?indeed\.(com|co\.uk|ca|co\.in|com\.au)$/.test(host) ||
        !/^\/(?:m\/)?viewjob\/?$/.test(u.pathname) || ids.length !== 1 ||
        Array.from(u.searchParams.keys()).filter(k=>k.toLowerCase()==='jk').length !== 1 ||
        !/[?&]jk=[0-9a-fA-F]{16}(?:&|$)/.test(u.search) || key !== 'indeed:'+ids[0].toLowerCase()) return 'review';
    if (kind === 'board_native' && !destination) return 'indeed_human_only';
    return kind === 'external' && portalDestination(destination) === 'employer' ? 'employer' : 'review';
  }
  const id = /^\/jobs\/view\/(?:[A-Za-z0-9-]+-)?([1-9]\d{0,24})\/?$/.exec(u.pathname)?.[1];
  if (!/(^|\.)linkedin\.com$/.test(host) || !id || key !== 'linkedin:'+id) return 'review';
  if (kind === 'board_native' && !destination) return 'linkedin_human_only';
  return kind === 'external' && portalDestination(destination) === 'employer' ? 'employer' : 'review';
}

export function evaluatePortalAccess(context: unknown, operation: unknown, now = Date.now()): PortalDecision {
  if (!record(context)) return deny('permission_missing');
  const dest = portalDestination(context.url);
  if (dest !== 'employer') return deny(dest);
  if (context.paused !== false || context.enabled !== true) return deny('paused');
  if (context.compatible !== true) return deny('incompatible');
  if (context.sensitive !== false) return deny('sensitive');
  if (context.authorizedSource !== true) return deny('unverified');

  const g = context.grant;
  if (!record(g) || g.status !== 'approved' || !label(g.evidence) || !label(g.reviewer) ||
      !Number.isSafeInteger(g.version) || Number(g.version) < 1 ||
      (g.purpose !== 'inspection' && g.purpose !== 'preparation')) return deny('permission_missing');
  if (!Number.isSafeInteger(now) || now < 0 || typeof g.expiresAt !== 'number' ||
      !Number.isSafeInteger(g.expiresAt) || g.expiresAt <= now) return deny('expired');
  if (g.version !== context.policyVersion || g.url !== context.url ||
      !Number.isSafeInteger(g.routeVersion) || Number(g.routeVersion) < 1 ||
      g.routeVersion !== context.routeVersion ||
      ['region','tenant','employer','requisition'].some(k => !label(g[k]) || g[k] !== context[k])) {
    return deny('scope_changed');
  }

  const allowed: readonly string[] = g.purpose === 'inspection' ? inspection : preparation;
  if (typeof operation !== 'string' || !allowed.includes(operation) || !Array.isArray(g.operations) ||
      !g.operations.includes(operation) || g.operations.length > allowed.length ||
      new Set(g.operations).size !== g.operations.length ||
      g.operations.some(item => !allowed.includes(item))) return deny('not_granted');
  if (g.purpose === 'inspection') {
    // Permission for a clean, synthetic context must never mount a candidate profile.
    if (context.behavior !== 'inspect' || context.candidateAuthority !== false) return deny('unverified');
  } else if (context.approvedRoute !== true || context.candidateAuthority !== true ||
      context.behavior !== 'write' || (operation === 'account' && context.accountConsent !== true)) {
    return deny('unverified');
  }
  return { decision: 'allow', reason: 'permitted', policyVersion: Number(g.version), scope: g.purpose, expiresAt: g.expiresAt };
}

// Obtain a fresh decision for precisely one effect. Do not catch an uncertain
// outcome as a denial or automatically repeat an effect after an exception.
export async function withPortalAccess<T>(
  read: () => unknown | Promise<unknown>, operation: PortalOperation,
  perform: (grant: PortalDecision) => T | Promise<T>, clock = Date.now,
) {
  let grant: PortalDecision;
  try { grant = evaluatePortalAccess(await read(), operation, clock()); }
  catch { grant = deny('permission_missing'); }
  if (grant.decision === 'deny') return { grant, performed: false as const };
  return { grant, performed: true as const, result: await perform(grant) };
}
