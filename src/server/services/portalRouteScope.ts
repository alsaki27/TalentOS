/** Shared, deterministic case grouping scope for un-enrolled saved URLs. */
export function sanitizeUnmanagedRouteScope(pathname:string){
  if(!pathname.startsWith("/")||pathname.includes("\\")||pathname.includes("?"))return pathname;
  const parts=pathname.split("/").slice(1);
  const dynamic=/^(?:\d{2,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-z0-9._~-]{32,}|[a-z0-9._~-]{1,80}-\d{2,})$/i;
  const normalized=parts.map(part=>!part?"":/%[0-9a-f]{2}/i.test(part)||dynamic.test(part)?"~":part);
  return (`/${normalized.join("/")}`).slice(0,500).replace(/\/$/,"")||"/";
}
