import { createHash } from "node:crypto";

/** A short name for one employer's job board, without keeping its address. */
export function boardKey(jobUrl: string): string | null {
  try {
    const url = new URL(jobUrl);
    // Embedded Greenhouse forms share a path and name the employer in `for`.
    const employer = url.searchParams.get("for") ?? url.pathname.split("/")[1] ?? "";
    // An embedded form without that name could be any employer's.
    if (employer.toLowerCase() === "embed") return null;
    return createHash("sha256").update(`${url.hostname}/${employer}`.toLowerCase()).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}
