// A preparation-only lease may name one extra destination. Do not rewrite
// the job record or carry a different tenant, job number or tracking query.
export function verifiedFormRoute(raw: string, portal: string, origins: readonly string[]): string | undefined {
  let url: URL;
  try { url = new URL(raw); } catch { return; }
  if (url.href !== raw || url.username || url.password || url.hash || !origins.includes(url.origin)) return;
  if (portal === 'greenhouse' && url.origin === 'https://boards.greenhouse.io' &&
      origins.includes('https://job-boards.greenhouse.io')) {
    const id = /^\/[A-Za-z0-9_-]+\/jobs\/([1-9][0-9]{0,17})$/.exec(url.pathname)?.[1];
    if (id && raw === url.origin + url.pathname + '?gh_jid=' + id)
      return 'https://job-boards.greenhouse.io' + url.pathname + url.search;
  }
  if (portal === 'lever' && ['https://jobs.lever.co', 'https://jobs.eu.lever.co'].includes(url.origin) &&
      raw === url.origin + url.pathname &&
      /^\/[\w-]+\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(url.pathname)) return raw + '/apply';
}
