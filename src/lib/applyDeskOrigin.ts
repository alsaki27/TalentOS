// The talent.skarion.com proxy addresses the production Worker by its own
// hostname. Only that exact pair is an alias. No forwarded header can pick
// the issuer, redirect, MCP audience or origin required for staff POSTs.
export function deskRequestAllowed(requestUrl: string, canonical: string | undefined) {
  const url = new URL(requestUrl);
  const path = url.pathname;
  if (path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/oauth-protected-resource/api/mcp/apply-desk" ||
      ["/api/mcp/apply-desk","/api/ai-apply-queue/desk","/ai-apply-queue/desk"]
        .some(root => path === root || path.startsWith(root + "/"))) {
    const productionProxy = canonical === "https://talent.skarion.com" &&
      url.origin === "https://skarion-talent-os.skarion-talentos.workers.dev";
    return url.protocol === "https:" && (url.origin === canonical || productionProxy);
  }
  return true;
}
