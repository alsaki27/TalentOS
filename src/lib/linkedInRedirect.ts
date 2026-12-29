// They say where the visitor came from, never which job this is. The worker opens
// many sites only at the posting's own address, without them.
const tracking = /^(?:utm_[a-z]+|source|src|gh_src|gclid|fbclid)$/i;

/** The same posting without the tracking LinkedIn or the employer added to the link. */
function withoutTracking(target: URL): string {
  // Workday names a posting in the path alone.
  if (/\.myworkdayjobs\.com$/i.test(target.hostname)) target.search = "";
  const extra = [...new Set(target.searchParams.keys())].filter(name => tracking.test(name));
  for (const name of extra) target.searchParams.delete(name);
  return target.href;
}

/**
 * LinkedIn puts an employer's application address inside its own redirect page:
 * https://www.linkedin.com/safety/go/?url=<employer address>&urlhash=...&mt=...
 * Returns the address inside without its tracking fields, or null when this is not such a page or holds anything unexpected.
 */
export function unwrapLinkedInRedirect(value: string | null | undefined): string | null {
  try {
    const wrapper = new URL(value ?? "");
    if (wrapper.protocol !== "https:" || wrapper.username || wrapper.password || wrapper.port ||
        !/(^|\.)linkedin\.com$/i.test(wrapper.hostname) || !/^\/(?:safety\/go|redir\/redirect)\/?$/i.test(wrapper.pathname)) return null;
    // `urlhash` is LinkedIn's checksum of `url`, not a second address.
    const targets = wrapper.searchParams.getAll("url");
    if (targets.length !== 1 || !/^https:\/\//i.test(targets[0])) return null;
    const target = new URL(targets[0]);
    if (/(^|\.)linkedin\.com$/i.test(target.hostname)) return null;
    target.hash = "";
    return withoutTracking(target);
  } catch { return null; }
}
