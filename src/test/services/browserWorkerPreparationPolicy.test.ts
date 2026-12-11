import { afterEach, describe, expect, it, vi } from "vitest";
import { browserPolicySiteJoin, configuredBrowserPolicies, configuredPreparationPolicies, employerJobUrlSql,
  currentBrowserPolicy, parseBrowserPolicy } from "@/server/services/browserWorkerEmployerPolicy";

afterEach(() => vi.unstubAllEnvs());

describe("preparation-only employer routing", () => {
  const origin = "https://jobs.lever.co";
  const posting = `${origin}/example/1234`;
  const policy = { kind:"employer_prepare_only" as const, origin };

  it("routes a pinned HTTPS posting without enabling browser submission", () => {
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "false");
    vi.stubEnv("AI_APPLY_BROWSER_PREPARE_ORIGINS", JSON.stringify([origin]));
    expect(configuredPreparationPolicies()).toEqual([policy]);
    expect(configuredBrowserPolicies()).toEqual([policy]);
    expect(parseBrowserPolicy(policy, posting)).toEqual(policy);
    expect(currentBrowserPolicy(policy, posting)).toEqual(policy);
    expect(browserPolicySiteJoin("$3")).toContain("jsonb_array_elements($3::jsonb)");
    expect(employerJobUrlSql("policy")).toContain("NOT (policy ? 'receiptUrl')");
  });

  it("rejects changed origins, job paths, credentials and extra policy fields", () => {
    expect(parseBrowserPolicy(policy, "https://jobs.lever.co/")).toBeNull();
    expect(parseBrowserPolicy(policy, "https://other.example.test/example/1234")).toBeNull();
    expect(parseBrowserPolicy(policy, "https://user:pass@jobs.lever.co/example/1234")).toBeNull();
    expect(parseBrowserPolicy({ ...policy, submitLabel:"Submit application" }, posting)).toBeNull();
    expect(parseBrowserPolicy(policy, `${posting}#apply`)).toBeNull();
  });

  it("fails closed on invalid or duplicate configuration", () => {
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_BROWSER_PREPARE_ORIGINS", JSON.stringify([origin, origin]));
    expect(configuredPreparationPolicies()).toEqual([]);
    vi.stubEnv("AI_APPLY_BROWSER_PREPARE_ORIGINS", JSON.stringify(["https://linkedin.com"]));
    expect(configuredPreparationPolicies()).toEqual([]);
    vi.stubEnv("AI_APPLY_BROWSER_PREPARE_ORIGINS", "not-json");
    expect(configuredPreparationPolicies()).toEqual([]);
  });
});
