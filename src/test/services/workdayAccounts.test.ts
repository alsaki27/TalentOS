import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAutomationEffective } from "@/server/services/automationControls";
import { isWorkdayAccountAutomationAllowed, isWorkdayTenantOrigin, workdayAccountsEnabled } from "@/server/services/workdayAccounts";

vi.mock("@/server/services/automationControls", () => ({ isAutomationEffective: vi.fn() }));

const origin = "https://example.wd5.myworkdayjobs.com";
const ticket = { queueLane: "ai_apply", portalAccessId: null, playbookRequired: false,
  jobUrl: `${origin}/external/job/CAD_JR1`, policyOrigin: origin, policyPortal: "workday", accountEmail: "person@candidate.example.test" };

describe("Workday tenant origins", () => {
  it.each([origin, "https://acme-corp.wd501.myworkdayjobs.com", "https://a.wd1.myworkdayjobs.com"])("accepts %s", value => {
    expect(isWorkdayTenantOrigin(value)).toBe(true);
  });
  it.each([
    "https://example.wd5.myworkdayjobs.com.evil.example",
    "https://example.wd5.myworkdayjobs-login.com",
    "https://example.wd5.evilmyworkdayjobs.com",
    "https://example.wd5.myworkdayjobs.co",
    "https://evil.example.wd5.myworkdayjobs.com",
    "https://wd5.myworkdayjobs.com",
    "https://myworkdayjobs.com",
    "https://example.myworkdayjobs.com",
    "https://-example.wd5.myworkdayjobs.com",
    "https://example.wd5.myworkdayjobs.com:8443",
    "https://example.wd5.myworkdayjobs.com/external",
    "https://example.wd5.myworkdayjobs.com/",
    "https://user@example.wd5.myworkdayjobs.com",
    "http://example.wd5.myworkdayjobs.com",
    "https://www.linkedin.com",
    "https://www.indeed.com",
    "not a url",
    "",
    null,
  ])("rejects %s", value => {
    expect(isWorkdayTenantOrigin(value)).toBe(false);
  });
});

describe("Workday account grant for one ticket", () => {
  beforeEach(() => {
    vi.stubEnv("AI_APPLY_WORKDAY_ACCOUNTS_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    vi.mocked(isAutomationEffective).mockResolvedValue(true);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.mocked(isAutomationEffective).mockReset(); });

  it("is granted only for the leased ticket's own tenant", async () => {
    await expect(isWorkdayAccountAutomationAllowed(ticket)).resolves.toBe(true);
    expect(isAutomationEffective).toHaveBeenCalledWith("account_recovery");
  });
  it.each(["", "false", "TRUE", "1", " true"])("stays off when the switch is %j", async value => {
    vi.stubEnv("AI_APPLY_WORKDAY_ACCOUNTS_ENABLED", value);
    expect(workdayAccountsEnabled()).toBe(false);
    await expect(isWorkdayAccountAutomationAllowed(ticket)).resolves.toBe(false);
  });
  it("is refused while mail recovery is configured off", async () => {
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    await expect(isWorkdayAccountAutomationAllowed(ticket)).resolves.toBe(false);
  });
  it("is refused while the database switch is off or all automation is paused", async () => {
    vi.mocked(isAutomationEffective).mockResolvedValue(false);
    await expect(isWorkdayAccountAutomationAllowed(ticket)).resolves.toBe(false);
  });
  it.each([
    ["a manual lane", { queueLane: "manual" }],
    ["a tenant portal grant", { portalAccessId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }],
    ["a reviewed playbook ticket", { playbookRequired: true }],
    ["no approved account email", { accountEmail: null }],
    ["another portal", { policyPortal: "greenhouse" }],
    ["a different job origin", { jobUrl: "https://other.wd5.myworkdayjobs.com/external/job/CAD_JR1" }],
    ["a look-alike", { policyOrigin: "https://example.wd5.myworkdayjobs.com.evil.example",
      jobUrl: "https://example.wd5.myworkdayjobs.com.evil.example/external/job/CAD_JR1" }],
    ["an unparsable job", { jobUrl: "not a url" }],
  ])("is refused for %s", async (_name, change) => {
    await expect(isWorkdayAccountAutomationAllowed({ ...ticket, ...change })).resolves.toBe(false);
  });
});
