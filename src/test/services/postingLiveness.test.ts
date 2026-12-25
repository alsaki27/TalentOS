import { describe, expect, it, vi } from "vitest";
vi.mock("@/server/db/neon", () => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
import { boardPosting, checkPosting } from "@/server/services/aiApplyAgents/postingLiveness";

const ID = "1f0a6d2e-3b4c-4d5e-8f90-123456789abc";
const reply = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });

describe("closed posting check", () => {
  it("reads the board and posting from a job link", () => {
    expect(boardPosting("https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=x")?.apiUrl)
      .toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345");
    expect(boardPosting(`https://jobs.lever.co/acme/${ID}/apply`)?.apiUrl).toBe(`https://api.lever.co/v0/postings/acme/${ID}`);
    expect(boardPosting(`https://jobs.eu.lever.co/acme/${ID}`)?.apiUrl).toBe(`https://api.eu.lever.co/v0/postings/acme/${ID}`);
    expect(boardPosting(`https://jobs.ashbyhq.com/Acme%20Labs/${ID}/application`)?.apiUrl)
      .toBe("https://api.ashbyhq.com/posting-api/job-board/Acme%20Labs");
  });

  it.each([
    "https://careers.example.com/jobs/1", "http://jobs.lever.co/acme/" + ID, "https://jobs.lever.co/acme",
    "https://job-boards.greenhouse.io/acme", "https://job-boards.eu.greenhouse.io/acme/jobs/1",
    "https://jobs.ashbyhq.com.evil.example/acme/" + ID, "not a link",
  ])("leaves %s alone", url => { expect(boardPosting(url)).toBeNull(); });

  const greenhouse = boardPosting("https://job-boards.greenhouse.io/acme/jobs/4012345")!;
  const ashby = boardPosting(`https://jobs.ashbyhq.com/acme/${ID}`)!;

  // Cloudflare refuses redirect "error" at this app's compatibility date, so every check failed on the live site.
  it("asks the board in a way Cloudflare accepts, and never follows a redirect", async () => {
    const board = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.redirect === "error") throw new TypeError("Invalid redirect value");
      return new Response(JSON.stringify({ id: 4012345 }), { status: 200 });
    });
    vi.stubGlobal("fetch", board);
    try {
      expect(await checkPosting(greenhouse)).toBe("listed");
      board.mockImplementation(async () => new Response(null, { status: 302, headers: { location: "https://example.com/" } }));
      expect(await checkPosting(greenhouse)).toBe("unknown");
      expect(board).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });

  it("tells a listed posting from a removed one", async () => {
    expect(await checkPosting(greenhouse, reply(200, { id: 4012345 }))).toBe("listed");
    expect(await checkPosting(greenhouse, reply(404))).toBe("closed");
    expect(await checkPosting(ashby, reply(200, { jobs: [{ jobUrl: `https://jobs.ashbyhq.com/acme/${ID}`, isListed: false }] }))).toBe("listed");
    expect(await checkPosting(ashby, reply(200, { jobs: [{ id: "other" }] }))).toBe("closed");
  });

  it.each([
    ["a server error", greenhouse, reply(500)], ["rate limiting", greenhouse, reply(429)],
    ["another posting's record", greenhouse, reply(200, { id: 7 })], ["a missing Ashby board", ashby, reply(404)],
    ["an unexpected Ashby reply", ashby, reply(200, {})],
    ["a timeout", ashby, async () => { throw new Error("timeout"); }],
  ] as const)("decides nothing after %s", async (_name, posting, read) => {
    expect(await checkPosting(posting, read as () => Promise<Response>)).toBe("unknown");
  });
});
