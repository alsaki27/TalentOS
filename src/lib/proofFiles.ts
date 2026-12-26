// Application proofs are kept in a private bucket. Saved rows still hold the
// address each file had when it was uploaded, so turn that into the signed-in
// route before showing it. The saved value stays as it is: staff receipt checks
// hash it.

const PROOF_KEY = /^application-proofs\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/i;

export function isProofKey(key: string): boolean {
  return PROOF_KEY.test(key);
}

export function proofHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const { hostname, pathname } = new URL(url);
    if (!hostname.endsWith(".r2.dev")) return url;
    const key = decodeURIComponent(pathname.slice(1));
    return isProofKey(key) ? `/api/files?key=${encodeURIComponent(key)}` : url;
  } catch {
    return url;
  }
}
