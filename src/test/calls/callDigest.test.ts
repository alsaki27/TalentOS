import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
const mail = vi.hoisted(() => ({ isGraphMailConfigured: vi.fn(), sendGraphMail: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/lib/msGraphMail", () => mail);

import { easternTime, sendCallDigest } from "@/server/services/callDigest";
import { categoryFromTitle } from "@/lib/calls/categories";

const EVENING = new Date("2026-12-31T23:05:00Z"); // 6:05 PM in New York
const call = { id: "c-1", title: "Call with <Jo>", started_at: "2026-12-31T15:00:00Z", total: 1 };
const profiles = [
  { user_id: "1", email: "admin@example.com", role: "admin", role_variant: null },
  { user_id: "2", email: "manager@example.com", role: "manager", role_variant: null },
];

function scenario(waiting: unknown[] = [call]) {
  db.query.mockImplementation(async (sql: string) => (sql.includes("FROM profiles") ? profiles : waiting));
  db.queryOne.mockResolvedValue({ recipient: "admin@example.com" });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CALL_EMAIL_ENABLED", "true");
  mail.isGraphMailConfigured.mockReturnValue(true);
  mail.sendGraphMail.mockResolvedValue({ success: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("end of day call list", () => {
  it("uses New York time, summer and winter", () => {
    expect(easternTime(EVENING)).toEqual({ day: "2026-12-31", hour: 18 });
    expect(easternTime(new Date("2026-07-01T22:00:00Z"))).toEqual({ day: "2026-07-01", hour: 18 });
  });

  it("emails only admins, once claimed", async () => {
    scenario();
    await expect(sendCallDigest(EVENING)).resolves.toEqual({ sent: 1, failed: 0 });
    expect(mail.sendGraphMail).toHaveBeenCalledTimes(1);
    const message = mail.sendGraphMail.mock.calls[0][0];
    expect(message.to).toBe("admin@example.com");
    expect(message.subject).toBe("1 call is waiting to be matched");
    expect(message.html).toContain("Call with &lt;Jo&gt;");
    expect(message.html).toContain("/calls/c-1");
  });

  it("sends nothing outside 6 PM, when switched off, or when nothing is waiting", async () => {
    scenario();
    await sendCallDigest(new Date("2026-12-31T22:59:00Z"));
    await sendCallDigest(new Date("2027-01-01T00:00:00Z"));
    vi.stubEnv("CALL_EMAIL_ENABLED", "false");
    await sendCallDigest(EVENING);
    vi.stubEnv("CALL_EMAIL_ENABLED", "true");
    scenario([]);
    await sendCallDigest(EVENING);
    expect(mail.sendGraphMail).not.toHaveBeenCalled();
  });

  it("does not send what another tick already claimed", async () => {
    scenario();
    db.queryOne.mockResolvedValue(null);
    await sendCallDigest(EVENING);
    expect(mail.sendGraphMail).not.toHaveBeenCalled();
  });

  it.each([["Microsoft Graph sendMail error (429): slow down", true], ["The operation was aborted due to timeout", false]])(
    "after %j it may retry: %s", async (error, retry) => {
      scenario();
      mail.sendGraphMail.mockResolvedValue({ success: false, error });
      await sendCallDigest(EVENING);
      expect(db.execute.mock.calls[0][1][3]).toBe(retry);
    });

  it("knows a daily standup is internal from its title", () => {
    for (const title of ["Daily Standup", "daily stand-up", "Team stand up"]) expect(categoryFromTitle(title)).toBe("internal");
    expect(categoryFromTitle("Standard check-in")).toBeNull();
  });
});
