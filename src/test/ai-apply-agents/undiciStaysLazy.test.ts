import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// Cloudflare cannot load undici. One top-level import made the agent dispatcher
// and the suggestions route answer 500 to every request, with nothing in CI to show it.
vi.mock("undici", () => { throw new Error("undici cannot load in this runtime"); });
vi.mock("node:dns/promises", () => {
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  return { default: { lookup }, lookup };
});

describe("undici on Cloudflare", () => {
  it("costs the destination resolver one abstention and never an unpinned fetch", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html></html>"));
    const { fetchDestinationSnapshot } = await import("@/lib/ai/ai-apply-agents/destinationResolver");
    expect(await fetchDestinationSnapshot("https://hiring.cafe/viewjob/example", []))
      .toMatchObject({ status: "unresolved", diagnostic: "transport_error" });
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });

  // Cloudflare itself refuses a Worker's request to a private address.
  it("reads approved sites with the platform's own fetch on Cloudflare, one checked hop at a time", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async url => String(url).endsWith("/example")
      ? new Response(null, { status: 302, headers: { location: "https://not-approved.example/job" } })
      : new Response('<a href="https://jobs.lever.co/acme/1">Apply now</a>', { headers: { "content-type": "text/html" } }));
    const { fetchDestinationSnapshot } = await import("@/lib/ai/ai-apply-agents/destinationResolver");
    expect(await fetchDestinationSnapshot("https://hiring.cafe/viewjob/1", []))
      .toMatchObject({ status: "resolved", selected: { url: "https://jobs.lever.co/acme/1" } });
    expect(await fetchDestinationSnapshot("https://hiring.cafe/viewjob/example", []))
      .toMatchObject({ status: "unresolved", diagnostic: "unrecognized_redirect_host" });
    expect(await fetchDestinationSnapshot("https://not-approved.example/job", [])).toMatchObject({ diagnostic: "unsupported_source" });
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(fetched.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
    fetched.mockRestore();
    vi.unstubAllGlobals();
  });

  it("is never imported at the top of a source file", () => {
    const root = path.join(process.cwd(), "src");
    const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter(file => /\.(?:ts|tsx|js|mjs)$/.test(file) && !file.startsWith("test"))
      .filter(file => /^\s*(?:import\s+(?!type\b)[^;]*?from\s*|import\s*|export\s[^;]*?from\s*)["']undici["']/m
        .test(readFileSync(path.join(root, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
