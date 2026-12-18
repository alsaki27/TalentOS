import { describe, expect, it } from "vitest";
import {
  classifyDestination,
  destinationResolverInputForModel,
  fetchDestinationSnapshot,
  guardDestinationResolverOutput,
  isDestinationResolverAggregatorSource,
  parseDestinationResolverOutput,
  resolveDestinationSnapshot,
} from "@/lib/ai/ai-apply-agents/destinationResolver";

describe("AI Apply destination resolver", () => {
  it("allows HiringCafe's official root and subdomains while rejecting suffix lookalikes", async () => {
    expect(isDestinationResolverAggregatorSource("https://hiringcafe.com/jobs/role")).toBe(true);
    expect(isDestinationResolverAggregatorSource("https://careers.hiringcafe.com/jobs/role")).toBe(true);
    expect(isDestinationResolverAggregatorSource("https://hiringcafe.com.attacker.example/jobs/role")).toBe(false);
    let fetched = "";
    const result = await fetchDestinationSnapshot("https://careers.hiringcafe.com/jobs/role", [], async (url, init) => {
      fetched = url;
      expect(init.redirect).toBe("manual");
      return new Response('<a href="https://boards.greenhouse.io/mistral/example">Apply on employer site</a>', {
        headers: { "content-type": "text/html" },
      });
    });
    expect(fetched).toBe("https://careers.hiringcafe.com/jobs/role");
    expect(result).toMatchObject({ status: "resolved", method: "anchor", selected: {
      url: "https://boards.greenhouse.io/mistral/example", atsFamily: "greenhouse",
    } });
    const calls: string[] = [];
    const lookalike = await fetchDestinationSnapshot("https://hiringcafe.com.attacker.example/job", [], async url => {
      calls.push(url);
      return new Response("<html></html>", { headers: { "content-type": "text/html" } });
    });
    expect(lookalike.status).toBe("unresolved");
    expect(calls).toEqual([]);
  });

  it("fetches an allowlisted aggregator and resolves its employer ATS anchor without model-visible URLs", async () => {
    const fetcher = async (_url: string, init: RequestInit) => {
      expect(init.redirect).toBe("manual");
      return new Response('<a href="https://boards.greenhouse.io/acme/jobs/2?fixture=opaque">Apply on company site</a>', {
        headers: { "content-type": "text/html" },
      });
    };
    const result = await fetchDestinationSnapshot("https://hiring.cafe/jobs/example", [], fetcher);
    expect(result).toMatchObject({ status: "resolved", method: "anchor", selected: {
      url: "https://boards.greenhouse.io/acme/jobs/2", atsFamily: "greenhouse",
    } });
    expect(JSON.stringify(destinationResolverInputForModel(result))).not.toContain("token");
  });

  it("follows a bounded public redirect to an approved employer ATS", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: "https://acme.example/careers/apply?fixture=opaque" } });
    };
    const result = await fetchDestinationSnapshot("https://jobright.ai/role/1", ["acme.example"], fetcher);
    expect(calls).toBe(1);
    expect(result).toMatchObject({ status: "resolved", method: "redirect", selected: {
      url: "https://acme.example/careers/apply", atsFamily: "employer",
    } });
  });

  it("records only fixed diagnostic codes for rejected redirects and loops", async () => {
    const privateRedirect = await fetchDestinationSnapshot("https://simplify.jobs/job/1", [], async () =>
      new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }));
    expect(privateRedirect).toMatchObject({ status: "unresolved", diagnostic: "unsafe_redirect" });
    const unknownRedirect = await fetchDestinationSnapshot("https://simplify.jobs/job/1", [], async () =>
      new Response(null, { status: 302, headers: { location: "https://evil.example/collect" } }));
    expect(unknownRedirect).toMatchObject({ status: "unresolved", diagnostic: "unrecognized_redirect_host" });
    const loop = await fetchDestinationSnapshot("https://simplify.jobs/job/1", [], async url =>
      new Response(null, { status: 302, headers: { location: url } }));
    expect(loop).toMatchObject({ status: "unresolved", diagnostic: "redirect_loop" });
  });

  it("distinguishes transport, HTTP, content-type and no-link abstentions without retaining response data", async () => {
    const transportError = await fetchDestinationSnapshot("https://hiringcafe.com/jobs/role", [], async () => {
      throw new Error("private response token must not be retained");
    });
    const httpError = await fetchDestinationSnapshot("https://hiringcafe.com/jobs/role", [], async () =>
      new Response("private response body", { status: 403, headers: { "content-type": "text/html" } }));
    const nonHtml = await fetchDestinationSnapshot("https://hiringcafe.com/jobs/role", [], async () =>
      new Response("private response body", { headers: { "content-type": "application/json" } }));
    const noApplyLink = await fetchDestinationSnapshot("https://hiringcafe.com/jobs/role", [], async () =>
      new Response("<html><body>Role details</body></html>", { headers: { "content-type": "text/html" } }));

    expect(transportError.diagnostic).toBe("transport_error");
    expect(httpError.diagnostic).toBe("http_error");
    expect(nonHtml.diagnostic).toBe("non_html_response");
    expect(noApplyLink.diagnostic).toBe("no_apply_candidate");
    expect(JSON.stringify([transportError, httpError, nonHtml, noApplyLink])).not.toMatch(/private response|Role details/);
  });

  it("resolves a unique aggregator Apply link to a known ATS and strips tracking data", () => {
    const result = resolveDestinationSnapshot({
      sourceUrl: "https://hiring.cafe/jobs/role-1",
      redirectChain: [],
      pageHtml: '<a href="https://jobs.ashbyhq.com/acme/role?utm_source=board#apply">Apply now</a>',
      approvedEmployerDomains: [],
    });
    expect(result).toMatchObject({ status: "resolved", method: "anchor", selected: {
      url: "https://jobs.ashbyhq.com/acme/role", host: "jobs.ashbyhq.com", atsFamily: "ashby",
    } });
  });

  it("surfaces multiple valid employer destinations without choosing", () => {
    const result = resolveDestinationSnapshot({
      sourceUrl: "https://jobleads.com/jobs/role-2", redirectChain: [],
      pageHtml: '<a href="https://boards.greenhouse.io/acme/jobs/12">Apply</a><a href="https://careers.acme.example/job/12">Apply on company site</a>',
      approvedEmployerDomains: ["acme.example"],
    });
    const modelInput = destinationResolverInputForModel(result);
    expect(result.status).toBe("ambiguous");
    expect(modelInput).toHaveLength(2);
    expect(JSON.stringify(modelInput)).not.toContain("https://");
    expect(guardDestinationResolverOutput({ candidateIndex: 1, confidence: 0.99, reason: "apply_link" }, modelInput)).toEqual({
      candidateIndex: 1, confidence: 0.99, reason: "apply_link",
    });
    expect(guardDestinationResolverOutput({ candidateIndex: 2, confidence: 0.99, reason: "apply_link" }, modelInput)).toEqual({ reject: "selection_out_of_bounds" });
  });

  it("rejects redirect loops, excessive redirects and private destinations", () => {
    const base = { sourceUrl: "https://hiring.cafe/jobs/role", pageHtml: "", approvedEmployerDomains: [] as string[] };
    expect(resolveDestinationSnapshot({ ...base, redirectChain: ["https://hiring.cafe/jobs/role"] }).status).toBe("unresolved");
    expect(resolveDestinationSnapshot({ ...base, redirectChain: Array(6).fill("https://boards.greenhouse.io/acme/1") }).status).toBe("unresolved");
    expect(resolveDestinationSnapshot({ ...base, redirectChain: ["https://127.0.0.1/admin"] }).status).toBe("unresolved");
  });

  it("drops decoys and refuses LinkedIn/Indeed even when called from an aggregator", () => {
    const result = resolveDestinationSnapshot({
      sourceUrl: "https://simplify.jobs/job/role", redirectChain: [],
      pageHtml: '<a href="https://www.linkedin.com/jobs/view/123">Apply now</a><a href="https://boards.greenhouse.io/acme/1">Learn more</a>',
      approvedEmployerDomains: [],
    });
    expect(result.status).toBe("unresolved");
    expect(classifyDestination("www.indeed.com", ["indeed.com"])).toBeNull();
  });

  it("accepts only the strict model response shape and known index", () => {
    const parsed = parseDestinationResolverOutput('{"candidateIndex":0,"confidence":0.95,"reason":"apply_link"}');
    expect(parsed).toEqual({ candidateIndex: 0, confidence: 0.95, reason: "apply_link" });
    expect(parseDestinationResolverOutput('{"candidateIndex":0,"confidence":0.95,"reason":"apply_link","url":"https://evil.example"}')).toEqual({ error: "invalid_destination_selection" });
  });
});
