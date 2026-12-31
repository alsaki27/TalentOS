import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
const mail = vi.hoisted(() => ({ isGraphMailConfigured: vi.fn(), sendGraphMail: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/lib/msGraphMail", () => mail);

import { cancelCallEmail, queueCallEmail, resendCallEmail, sendCallAccessEmail, sendPendingCallEmails } from "@/server/services/callEmail";

const CALL = "00000000-0000-4000-8000-000000000001";

/** One claimable row; `eligibleAtSend` controls the re-check just before sending. */
function scenario({ attempts = 1, eligibleAtSend = true, recipient = "am@skarion.com", category = null as string | null } = {}) {
  let claimed = false;
  db.queryOne.mockImplementation(async (sql: string) => {
    if (sql.includes("SKIP LOCKED")) {
      if (claimed) return null;
      claimed = true;
      return { id: "row-1", call_id: CALL, recipient, attempts };
    }
    if (sql.startsWith("SELECT overview")) return { overview: "<script>x</script>", points: ["A & B"], decisions: [], open_questions: [{ text: "When?" }] };
    if (sql.includes("RETURNING e.id")) return eligibleAtSend ? { id: "row-1" } : null;
    return { title: "Test <b>call</b>", started_at: "2026-01-02T02:30:00Z", candidate_name: category ? null : "Rina <i>Example</i>", category };
  });
  db.query.mockImplementation(async (sql: string) => sql.includes("call_access_requests") ? [] : sql.includes("call_action_items")
    ? [{ description: "Send <resume>", owner_text: "Sam Example", due_text: null, state: "approved" }]
    : [{ start_ms: "61000", speaker: "Speaker 1", final_text: "Hello <there>", english_text: "Hello <there>", needs_review: true }]);
}

const updates = () => db.execute.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CALL_EMAIL_ENABLED", "true");
  db.execute.mockResolvedValue({ rowCount: 1 });
  mail.isGraphMailConfigured.mockReturnValue(true);
  mail.sendGraphMail.mockResolvedValue({ success: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("call email", () => {
  it.each(["", "false", "TRUE", "1"])("sends nothing when CALL_EMAIL_ENABLED is %j", async (value) => {
    vi.stubEnv("CALL_EMAIL_ENABLED", value);
    scenario();
    await sendPendingCallEmails();
    expect(mail.sendGraphMail).not.toHaveBeenCalled();
    expect(db.queryOne).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("sends escaped minutes with a transcript attachment and marks the row sent", async () => {
    scenario();
    await expect(sendPendingCallEmails()).resolves.toMatchObject({ sent: 1, failed: 0 });
    const message = mail.sendGraphMail.mock.calls[0][0];
    expect(message.to).toBe("am@skarion.com");
    expect(message.html).toContain("&lt;script&gt;");
    expect(message.html).toContain("Send &lt;resume&gt;");
    expect(message.html).toContain("A &amp; B");
    expect(message.html).not.toMatch(/<script>|<b>|<i>|<resume>/);
    expect(message.html).toContain("Candidate: Rina &lt;i&gt;Example");
    expect(message.html).toContain(`/calls/${CALL}"`);
    // 9:30 PM on the 1st in New York.
    expect(message.subject).toContain("Jan 1, 2026");
    expect(Buffer.from(message.attachments[0].contentBytes, "base64").toString()).toBe("[00:01:01] Speaker 1: Hello <there> [unclear, check the recording]");
    expect(updates().at(-1)!.sql).toContain("state = 'sent'");
  });

  it("does not send if the call stopped being eligible, and keeps the row pending", async () => {
    scenario({ eligibleAtSend: false });
    await expect(sendPendingCallEmails()).resolves.toMatchObject({ sent: 0, deferred: 1 });
    expect(mail.sendGraphMail).not.toHaveBeenCalled();
    expect(updates().at(-1)!.sql).toContain("state = 'pending'");
  });

  it.each([[1, "pending"], [3, "failed"]])("after a definite rejection on attempt %i the row is %s", async (attempts, state) => {
    scenario({ attempts });
    mail.sendGraphMail.mockResolvedValue({ success: false, error: "Microsoft Graph sendMail error (429): slow down" });
    await sendPendingCallEmails();
    expect(updates().at(-1)!.params[1]).toBe(state);
  });

  it("never retries when the outcome is unknown", async () => {
    scenario();
    mail.sendGraphMail.mockResolvedValue({ success: false, error: "The operation was aborted due to timeout" });
    await sendPendingCallEmails();
    expect(updates().at(-1)!.sql).toContain("state = 'failed'");
  });

  it("requeues only cancelled rows and cancels only pending ones", async () => {
    await queueCallEmail(CALL);
    await cancelCallEmail(CALL);
    const [queued, cancelled] = updates();
    expect(queued.sql).toContain("WHERE call_emails.state = 'cancelled'");
    expect(queued.params).toEqual([CALL, "am@skarion.com", "outreach@skarion.com"]);
    expect(cancelled.sql).toContain("state = 'pending'");
  });

  it("sends an outreach call to the outreach team, named as one", async () => {
    scenario({ recipient: "outreach@skarion.com", category: "consultation" });
    await sendPendingCallEmails();
    const message = mail.sendGraphMail.mock.calls[0][0];
    expect(message.to).toBe("outreach@skarion.com");
    expect(message.subject).toContain("Consultation call minutes");
    expect(message.html).toContain("Category: Consultation");
    expect(message.html).not.toContain("Candidate:");
  });

  it("sends again only what failed", async () => {
    await expect(resendCallEmail(CALL)).resolves.toBe(true);
    expect(updates()[0].sql).toContain("state = 'failed'");
    db.execute.mockResolvedValue({ rowCount: 0 });
    await expect(resendCallEmail(CALL)).resolves.toBe(false);
  });

  it("holds back a needs_review call until minutes exist, at claim and again at send", async () => {
    scenario();
    await sendPendingCallEmails();
    const gates = db.queryOne.mock.calls.map(([sql]) => String(sql)).filter((sql) => /SKIP LOCKED|RETURNING e\.id/.test(sql));
    expect(gates).toHaveLength(3); // claim, send re-check, next claim
    for (const sql of gates) expect(sql).toContain("NOT LIKE 'needs_review%' OR EXISTS (SELECT 1 FROM call_minutes");
  });
});

describe("call access email", () => {
  const approved = () => db.queryOne.mockResolvedValueOnce({ call_id: CALL, email: "sam@example.com", started_at: "2026-01-02T10:00:00Z", title: "Secret title" });

  it("sends only a link and the date to the requester", async () => {
    vi.stubEnv("TALENTOS_BASE_URL", "https://example.test/");
    approved();
    await expect(sendCallAccessEmail("req-1")).resolves.toEqual({ sent: true });
    const message = mail.sendGraphMail.mock.calls[0][0];
    expect(message.to).toBe("sam@example.com");
    expect(message.html).toContain(`https://example.test/calls/${CALL}`);
    expect(message.html).toContain("Jan 2, 2026");
    expect(message.html + message.subject).not.toContain("Secret title");
    expect(message.attachments).toBeUndefined();
    const claim = String(db.queryOne.mock.calls[0][0]);
    expect(claim).toContain("SET emailed_at = now()");
    expect(claim).toContain("q.state = 'approved' AND q.emailed_at IS NULL");
    expect(claim).toContain("p.is_active");
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("sends nothing when switched off, or when there is nothing to claim", async () => {
    vi.stubEnv("CALL_EMAIL_ENABLED", "false");
    await sendCallAccessEmail("req-1");
    expect(db.queryOne).not.toHaveBeenCalled();
    vi.stubEnv("CALL_EMAIL_ENABLED", "true");
    db.queryOne.mockResolvedValue(null);
    await expect(sendCallAccessEmail("req-1")).resolves.toEqual({ sent: false });
    expect(mail.sendGraphMail).not.toHaveBeenCalled();
  });

  it.each([
    ["Microsoft Graph sendMail error (429): slow down", 1],
    ["The operation was aborted due to timeout", 0],
  ])("after %j it releases emailed_at %i times", async (error, releases) => {
    approved();
    mail.sendGraphMail.mockResolvedValue({ success: false, error });
    await expect(sendCallAccessEmail("req-1")).resolves.toMatchObject({ sent: false });
    expect(db.execute).toHaveBeenCalledTimes(releases);
  });
});
