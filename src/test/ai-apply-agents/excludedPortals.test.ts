import { describe, expect, it } from "vitest";
import { isExcludedLinkedInOrIndeedHost } from "@/lib/ai/ai-apply-agents/excludedPortals";

describe("LinkedIn and Indeed host exclusion", () => {
  it.each([
    "linkedin.cn",
    "auth.linkedin.cn",
    "www.linkedin.com",
    "indeed.co.uk",
    "uk.indeed.com",
    "apply.jobs.indeed.co.uk",
  ])("excludes %s", (host) => {
    expect(isExcludedLinkedInOrIndeedHost(host)).toBe(true);
  });

  it.each(["notindeed.example", "linkedin-jobs.example", "example.com", ""]) (
    "does not exclude lookalike or unrelated host %s", (host) => {
      expect(isExcludedLinkedInOrIndeedHost(host)).toBe(false);
    },
  );
});
