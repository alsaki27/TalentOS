import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), query: vi.fn(), execute: vi.fn(), graphConfigured: vi.fn(), sendGraph: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne:mocks.queryOne,query:mocks.query,execute:mocks.execute }));
vi.mock("@/lib/msGraphMail", () => ({ isGraphMailConfigured:mocks.graphConfigured,sendGraphMail:mocks.sendGraph }));

import { sendEmail } from "@/lib/emailService";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV","test");
  vi.stubEnv("TALENTOS_LOCAL_LAB_MODE","true");
  vi.stubEnv("AI_PROVIDER","mock");
  vi.stubEnv("AI_APPLY_EMAIL_MOCK","true");
  vi.stubEnv("TALENTOS_FAKE_GMAIL_BASE_URL","http://127.0.0.1:9234");
  vi.stubEnv("TALENTOS_FAKE_GMAIL_FIXTURE_DIR","scripts/local-lab/fake-mailbox-fixtures");
  vi.stubEnv("RESEND_API_KEY","resend-test-key-must-not-be-used");
  mocks.graphConfigured.mockReturnValue(true);
  mocks.sendGraph.mockResolvedValue({ success:true });
  mocks.queryOne.mockResolvedValue({ id:"77777777-7777-4777-8777-777777777777" });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("local fake mailbox outbound", () => {
  it("records only locally and never calls Graph or Resend", async () => {
    const fetchSpy = vi.spyOn(globalThis,"fetch");
    const result = await sendEmail({ to:"candidate@candidate.local.test",subject:"Synthetic question",body:"A local-only fixture.",
      candidateId:"11111111-1111-4111-8111-111111111111" });
    expect(result).toMatchObject({ success:true,logId:"77777777-7777-4777-8777-777777777777" });
    expect(mocks.sendGraph).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.queryOne).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO email_logs"),
      expect.arrayContaining(["11111111-1111-4111-8111-111111111111","Synthetic question","A local-only fixture.","sent"]));
    fetchSpy.mockRestore();
  });

  it("delivers account credentials without persisting them in the email history", async () => {
    vi.stubEnv("AI_APPLY_EMAIL_MOCK", "false");
    const body = "<p>Private test reset link</p>";
    await sendEmail({ to: "portal@example.test", subject: "Reset password", body, sensitive: true });
    expect(mocks.sendGraph).toHaveBeenCalledWith(expect.objectContaining({ html: body }));
    expect(mocks.queryOne).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO email_logs"),
      expect.arrayContaining(["[Private account email]"]));
    expect(mocks.queryOne.mock.calls[0][1]).not.toContain(body);
  });

  it("keeps ordinary configured Graph delivery unchanged outside fake mode", async () => {
    vi.stubEnv("AI_APPLY_EMAIL_MOCK","false");
    const result = await sendEmail({ to:"candidate@example.test",subject:"Normal message",body:"Provider route." });
    expect(result.success).toBe(true);
    expect(mocks.sendGraph).toHaveBeenCalledOnce();
  });

  it("fails closed when fake mode is requested without every local gate", async () => {
    vi.stubEnv("TALENTOS_FAKE_GMAIL_BASE_URL","https://example.test");
    const result = await sendEmail({ to:"candidate@candidate.local.test",subject:"No send",body:"No network." });
    expect(result.success).toBe(false);
    expect(mocks.sendGraph).not.toHaveBeenCalled();
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });
});
