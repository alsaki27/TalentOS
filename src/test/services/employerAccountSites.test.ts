import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAutomationEffective } from "@/server/services/automationControls";
import { employerAccountSiteAllowed, employerAccountSiteForOrigin, enabledEmployerAccountSites } from "@/server/services/employerAccountSites";

vi.mock("@/server/services/automationControls", () => ({ isAutomationEffective: vi.fn() }));

const origin = "https://careers-example.icims.com";
const ticket = { queueLane: "ai_apply", portalAccessId: null, playbookRequired: false,
  jobUrl: `${origin}/jobs/1234/designer/job`, policyOrigin: origin, policyPortal: "icims", accountEmail: "person@candidate.example.test" };

beforeEach(() => {
  vi.stubEnv("AI_APPLY_EMPLOYER_ACCOUNT_SITES", "icims");
  vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
  vi.mocked(isAutomationEffective).mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.mocked(isAutomationEffective).mockReset(); });

describe("employer account sites", () => {
  it.each([["", []], ["icims", ["icims"]], [" icims , ultipro,icims", ["icims", "ultipro"]], ["icims,typo", []], ["toString", []]])("reads %j", (value, expected) => {
    vi.stubEnv("AI_APPLY_EMPLOYER_ACCOUNT_SITES", value);
    expect(enabledEmployerAccountSites()).toEqual(expected);
  });
  it.each(["https://login.icims.com", "https://www.icims.com", "https://icims.com", "https://a.b.icims.com", "https://careers-example.icims.com.evil.example",
    "https://evilicims.com", "http://careers-example.icims.com", `${origin}/`, `${origin}:8443`, "https://recruiting2.ultipro.com", "", null])("refuses %s", value => {
    expect(employerAccountSiteForOrigin(value)).toBeNull();
  });
  it("knows UltiPro's two posting hosts and not its sign-in host", () => {
    vi.stubEnv("AI_APPLY_EMPLOYER_ACCOUNT_SITES", "ultipro");
    for (const host of ["recruiting", "recruiting2"]) expect(employerAccountSiteForOrigin(`https://${host}.ultipro.com`)).toBe("ultipro");
    for (const host of ["signin-us", "recruiting3"]) expect(employerAccountSiteForOrigin(`https://${host}.ultipro.com`)).toBeNull();
  });
  it("grants only the leased ticket's own site", async () => {
    await expect(employerAccountSiteAllowed(ticket)).resolves.toBe("icims");
    expect(isAutomationEffective).toHaveBeenCalledWith("account_recovery");
  });
  it.each([
    ["a manual lane", { queueLane: "manual" }],
    ["a tenant portal grant", { portalAccessId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }],
    ["a reviewed playbook ticket", { playbookRequired: true }],
    ["no approved account email", { accountEmail: null }],
    ["another portal", { policyPortal: "generic" }],
    ["another employer's posting", { jobUrl: "https://careers-other.icims.com/jobs/1234/designer/job" }],
  ])("is refused for %s", async (_name, change) => {
    await expect(employerAccountSiteAllowed({ ...ticket, ...change })).resolves.toBeNull();
  });
  it("is refused while the site, mail recovery or automation is off", async () => {
    vi.stubEnv("AI_APPLY_EMPLOYER_ACCOUNT_SITES", "");
    await expect(employerAccountSiteAllowed(ticket)).resolves.toBeNull();
    vi.stubEnv("AI_APPLY_EMPLOYER_ACCOUNT_SITES", "icims");
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    await expect(employerAccountSiteAllowed(ticket)).resolves.toBeNull();
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    vi.mocked(isAutomationEffective).mockResolvedValue(false);
    await expect(employerAccountSiteAllowed(ticket)).resolves.toBeNull();
  });
});
