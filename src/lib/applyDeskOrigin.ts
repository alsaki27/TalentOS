// The Worker sees the original external URL. Next's adapter can rebuild it
// with an internal host or protocol. Never take the issuer from proxy headers.
export function deskRequestAllowed(requestUrl: string, canonical: string | undefined) {
  const url = new URL(requestUrl);
  const path = url.pathname;
  if (path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/oauth-protected-resource/api/mcp/apply-desk" ||
      ["/api/mcp/apply-desk","/api/ai-apply-queue/desk","/ai-apply-queue/desk"]
        .some(root => path === root || path.startsWith(root + "/"))) {
    return url.protocol === "https:" && url.origin === canonical;
  }
  return true;
}
