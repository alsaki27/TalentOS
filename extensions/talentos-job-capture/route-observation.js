// Route hints are observations only. TalentOS must bind them to the saved
// posting and independently review any external destination before promotion.
function safeRouteHttpsUrl(value, base) {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value) || !/^(?:https:\/\/|\/[^/])/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || host === 'localhost' ||
      host.endsWith('.localhost') || host.endsWith('.local') || host.startsWith('[') || host === '0.0.0.0' ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) ||
      /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return null;
    url.hash = '';
    return url;
  } catch { return null; }
}

function isExactRouteSelection(expected, actual) {
  const left = safeRouteHttpsUrl(expected);
  const right = safeRouteHttpsUrl(actual);
  return !!left && !!right && left.href === right.href;
}

function isRecognizedAtsDestination(value) {
  const url = safeRouteHttpsUrl(value);
  return !!url && /(^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com)$/i.test(url.hostname);
}

function unwrapLinkedInSafetyRedirect(value, base) {
  const wrapper = safeRouteHttpsUrl(value, base);
  if (!wrapper || !/(^|\.)linkedin\.com$/i.test(wrapper.hostname) || !/\/(?:safety\/go|redir\/redirect)\/?$/i.test(wrapper.pathname)) return null;
  // `urlhash` is LinkedIn's checksum of `url`, not a second address.
  const values = [...wrapper.searchParams.entries()].filter(([key]) => /^(?:url|target)$/i.test(key));
  if (values.length !== 1 || !values[0][1]) return null;
  const target = safeRouteHttpsUrl(values[0][1]);
  if (!target || /(^|\.)linkedin\.com$/i.test(target.hostname)) return null;
  return target.href;
}

function makeRouteObservation({ postingUrl, routeKind, destinationUrl = null, observationMethod, reasonCode = null }) {
  const posting = safeRouteHttpsUrl(postingUrl);
  if (!posting || !['board_native', 'direct_site', 'external', 'closed', 'unknown'].includes(routeKind)) return null;
  const destination = destinationUrl ? safeRouteHttpsUrl(destinationUrl, posting.href) : null;
  const allowDestination = routeKind === 'external' || routeKind === 'direct_site';
  return {
    postingUrl: posting.href,
    routeKind,
    destinationUrl: allowDestination ? destination?.href ?? null : null,
    destinationStatus: routeKind === 'closed' ? 'none' : 'unresolved',
    observationMethod: ['unique_job_bound_native_control', 'unique_job_bound_apply_control', 'linkedin_safety_redirect_unique',
      'verified_final_main_frame_url', 'verified_native_form_on_posting', 'direct_source_posting_unverified', 'explicit_closed_posting', 'route_unresolved'].includes(observationMethod)
      ? observationMethod : 'extension_unknown',
    reasonCode: typeof reasonCode === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(reasonCode) ? reasonCode : null,
    observedAt: new Date().toISOString(),
  };
}
