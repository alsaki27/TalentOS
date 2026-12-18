import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JobPostingLinks } from "@/app/ai-apply-queue/AiApplyActivity";

describe("Application Queue links for employer portals", () => {
  it("promotes the saved apply link and preserves its query and fragment", () => {
    const markup = renderToStaticMarkup(createElement(JobPostingLinks, { compact: true, preferApply: true, job: {
      source_url: "https://listing.example.test/jobs/35",
      apply_url: "https://custom-portal.example.test/apply?id=35#contact",
    } }));
    expect(markup).toContain('href="https://custom-portal.example.test/apply?id=35#contact"');
    expect(markup).toContain('target="_blank" rel="noopener noreferrer"');
    expect(markup.indexOf("Apply link")).toBeLessThan(markup.indexOf("View posting"));
  });

  it("offers a direct apply link when it is the only saved job URL", () => {
    const markup = renderToStaticMarkup(createElement(JobPostingLinks, { preferApply: true, job: {
      apply_url: "https://any-employer.example.test/roles/17/apply",
    } }));
    expect(markup).toContain("Apply link");
    expect(markup).not.toContain("View posting");
  });

  it("uses the apply label once when both saved links identify the same destination", () => {
    const url = "https://any-employer.example.test/apply/35";
    const markup = renderToStaticMarkup(createElement(JobPostingLinks, { preferApply: true, job: { source_url: url, apply_url: url } }));
    expect(markup).toContain("Apply link");
    expect(markup.match(/<a\b/g)).toHaveLength(1);
  });

  it("shows the valid posting when the apply link is invalid", () => {
    const source = "https://careers.example.test/jobs/35";
    for (const apply_url of ["javascript:void(0)", "/local/35", "//other.example.test/apply", "https://user:pass@other.example.test/apply"]) {
      const markup = renderToStaticMarkup(createElement(JobPostingLinks, { preferApply: true, job: { source_url: source, apply_url } }));
      expect(markup).toContain('href="https://careers.example.test/jobs/35"');
      expect(markup).toContain("View posting");
      expect(markup).not.toContain("Apply link");
    }
  });

  it("uses the route labels and exposes only a verified application URL when route reads are enabled", () => {
    const markup = renderToStaticMarkup(createElement(JobPostingLinks, { preferApply: true, job: {
      source_url: "https://listing.example.test/jobs/35",
      apply_url: "https://legacy-hint.example.test/apply/35",
      application_routes_enabled: true,
      application_route: { routeKind: "external", destinationStatus: "verified", destinationPlatform: "lever",
        effectiveApplicationUrl: "https://jobs.lever.co/acme/35", routeNeedsReview: false },
    } }));
    expect(markup).toContain('href="https://jobs.lever.co/acme/35"');
    expect(markup).toContain("Open application");
    expect(markup).toContain("Original posting");
    expect(markup).not.toContain("legacy-hint.example.test");
  });

  it("keeps route-enabled application URLs hidden until the route is verified", () => {
    const markup = renderToStaticMarkup(createElement(JobPostingLinks, { preferApply: true, job: {
      source_url: "https://listing.example.test/jobs/35",
      apply_url: "https://legacy-hint.example.test/apply/35",
      application_routes_enabled: true,
      application_route: { routeKind: "external", destinationStatus: "unresolved", destinationPlatform: "lever",
        effectiveApplicationUrl: "https://jobs.lever.co/acme/35", routeNeedsReview: true },
    } }));
    expect(markup).toContain('href="https://listing.example.test/jobs/35"');
    expect(markup).toContain("Original posting");
    expect(markup).toContain("Route needs review");
    expect(markup).not.toContain("Open application");
    expect(markup).not.toContain("jobs.lever.co");
    expect(markup).not.toContain("legacy-hint.example.test");
  });
});
