const sharedHosts = new Set([
  "boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io",
  "jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com", "recruiting.paylocity.com", "www.paycomonline.net",
]);
const reservedTenants = new Set(["jobs","job","careers","career","apply","application","applications","recruiting","company","positions","position"]);

/** Apply the same tenant check during enrollment and on every playbook resolution. */
export function validatePortalTenantScope(origin:string,routePrefix:string) {
  let host:string;
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return false; }
  if (!sharedHosts.has(host)) return true;
  const first = routePrefix.split("/").filter(Boolean)[0]?.toLowerCase();
  return Boolean(first && !reservedTenants.has(first));
}

/** Shared, deterministic case grouping scope for un-enrolled saved URLs. */
export function sanitizeUnmanagedRouteScope(pathname:string){
  if(!pathname.startsWith("/")||pathname.includes("\\")||pathname.includes("?"))return pathname;
  const parts=pathname.split("/").slice(1);
  const dynamic=/^(?:\d{2,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-z0-9._~-]{32,}|[a-z0-9._~-]{1,80}-\d{2,})$/i;
  const normalized=parts.map(part=>!part?"":/%[0-9a-f]{2}/i.test(part)||dynamic.test(part)?"~":part);
  return (`/${normalized.join("/")}`).slice(0,500).replace(/\/$/,"")||"/";
}
