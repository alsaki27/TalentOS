import { restrictedBoardPattern } from "@/server/services/portalAccessPolicy";
const restricted = new RegExp(restrictedBoardPattern, "i");

// Public preparation is a capability. The immutable job policy always carries the real origin.
export const PUBLIC_PREPARATION = "public-https";
export const publicHostPattern = "^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$";
export const reservedHostPattern = "(^|[.])(localhost|local|internal|home|lan|corp|invalid|test|example|onion|arpa|linkedin[.]com|skarion[.]com)$";
export function publicPostingOrigin(raw: string) {
  try {
    const url = new URL(raw);
    if (raw.length > 2048 || url.href !== raw || url.protocol !== "https:" || url.username || url.password ||
        url.port || url.origin.length > 253 || url.pathname === "/" || /[\s\p{Cc}\p{Cf}#\\]/u.test(raw) ||
        restricted.test(url.hostname) || !new RegExp(publicHostPattern).test(url.hostname) || new RegExp(reservedHostPattern).test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}
