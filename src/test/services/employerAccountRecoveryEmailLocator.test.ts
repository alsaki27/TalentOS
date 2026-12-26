import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkRecoveryEmail, countForwardedMail, forwardedSenderMatchesPortal, matchRecoveryEmail, locateEmployerAccountRecoveryEmail, traceAccountMail, type MetadataMessage, type RecoveryEmailScope } from "@/server/services/employerAccountRecoveryEmailLocator";
import { queryOne } from "@/server/db/neon";
import { getDecryptedGmailAccount, listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { ensureFreshAccessToken } from "@/server/services/gmailSyncService";
import { gmailFetch } from "@/lib/integrations/gmailApi";

vi.mock("@/server/db/neon", () => ({ queryOne: vi.fn() }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ getDecryptedGmailAccount: vi.fn(), listActiveSharedGmailAccount: vi.fn() }));
vi.mock("@/server/services/gmailSyncService", () => ({ ensureFreshAccessToken: vi.fn() }));
vi.mock("@/lib/integrations/gmailApi", () => ({ gmailFetch: vi.fn(), GmailHttpError: class extends Error {} }));

const ticketId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sourceObservationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mailboxAccountId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const candidateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const requestedAt = "2026-12-10T15:00:00.000Z";
const scope: RecoveryEmailScope = { ticketId, sourceObservationId, mailboxAccountId, candidateId,
  recipient: "one@jobs.example.test", portalDomain: "jobs.example.test", requestedAt, kind: "password_reset" };
const mail = "one@jobs.example.test";

function message(): MetadataMessage {
  return { id: "a1b2c3", internalDate: String(Date.parse(requestedAt) + 60_000), labelIds: ["INBOX"], payload: { headers: [
    { name: "Delivered-To", value: mail },
    { name: "Received", value: "from sender.jobs.example.test by mx.google.com with SMTPS id sample" },
    { name: "Authentication-Results", value: "mx.google.com; dmarc=pass header.from=jobs.example.test; dkim=pass header.i=@jobs.example.test header.s=mail header.b=AbcDef12" },
    { name: "DKIM-Signature", value: "v=1; d=jobs.example.test; s=mail; b=AbcDef12more; h=From:To:Subject:Date" },
    { name: "From", value: "Accounts <no-reply@jobs.example.test>" },
    { name: "To", value: mail },
    { name: "Subject", value: "Password reset" },
    { name: "Date", value: "Thu, 10 Dec 2026 15:00:30 GMT" },
  ] } };
}
function setHeader(m: MetadataMessage, name: string, value: string) {
  const headers = m.payload!.headers as { name: string; value: string }[];
  const header = headers.find(h => h.name === name)!;
  header.value = value;
}

describe("recovery email metadata matching", () => {
  it.each([
    ["Subject", "Your weekly jobs", "subject"], ["To", "two@jobs.example.test", "recipient"],
    ["DKIM-Signature", "v=1; d=other.example.test; s=mail; b=AbcDef12more; h=From:To:Subject:Date", "authentication:dkim"],
    ["Authentication-Results", "mx.google.com; dmarc=fail header.from=jobs.example.test", "authentication:dmarc"],
    ["Received", "from elsewhere", "authentication:received"],
  ])("names the rule a message fails: %s", (header, value, failed) => {
    const changed = message();
    setHeader(changed, header, value);
    expect(checkRecoveryEmail(scope, changed, mail)).toEqual({ failed });
  });

  it.each(["Reset your candidate account password", "Candidate Account Password Reset", "Reset Password", "Change your password"])(
    "reads \"%s\" as a password reset", subject => {
      const reset = message();
      setHeader(reset, "Subject", subject);
      expect(matchRecoveryEmail(scope, reset, mail)?.subject).toBe("password_reset");
    });

  it.each(["Your password was changed", "Your password reset was successful", "Verify your candidate account", "Password reset tips for job seekers"])(
    "does not read \"%s\" as a password reset", subject => {
      const other = message();
      setHeader(other, "Subject", subject);
      expect(checkRecoveryEmail(scope, other, mail)).toEqual({ failed: "subject" });
    });

  it("returns only ticket-bound, safe metadata for one authenticated direct message", () => {
    const result = matchRecoveryEmail(scope, message(), mail);
    expect(result).toEqual({ gmailMessageId: "a1b2c3", mailboxAccountId, ticketId, sourceObservationId,
      portalDomain: "jobs.example.test", recipient: mail, sender: "no-reply@jobs.example.test",
      subject: "password_reset", receivedAt: "2026-12-10T15:01:00.000Z" });
    expect(JSON.stringify(result)).not.toMatch(/AbcDef|token|code|body|snippet/i);
  });

  it.each([
    ["otp.workday.com", "no-reply", "Password reset", "password_reset"],
    ["myworkday.com", "workday.acme", "Verify your candidate account", "email_verification"],
  ] as const)("accepts forwarded %s mail only for the exact candidate and shared inbox", (senderDomain, localPart, subject, kind) => {
    const forwarded = message();
    const headers = forwarded.payload!.headers as { name: string; value: string }[];
    const sharedMailbox = "resets@agency.example.test";
    const workdayRecipient = "one@acme.myworkdayjobs.com";
    const workdayScope = { ...scope, recipient: workdayRecipient, portalDomain: "acme.myworkdayjobs.com", kind };
    setHeader(forwarded, "Subject", subject);
    setHeader(forwarded, "To", workdayRecipient);
    setHeader(forwarded, "Delivered-To", workdayRecipient);
    headers.push({ name: "Delivered-To", value: sharedMailbox });
    setHeader(forwarded, "From", `Workday <${localPart}@${senderDomain}>`);
    setHeader(forwarded, "DKIM-Signature", `v=1; d=${senderDomain}; s=mail; b=AbcDef12more; h=From:To:Subject:Date`);
    setHeader(forwarded, "Authentication-Results", `mx.google.com; arc=pass; dmarc=pass header.from=${senderDomain}; dkim=pass header.i=@${senderDomain} header.s=mail header.b=AbcDef12`);
    headers.splice(headers.findIndex(h => h.name === "Received"), 0,
      { name: "Received", value: "from forwarder.agency.example.test by mx.google.com with ESMTPS id forward" },
      { name: "X-Forwarded-To", value: sharedMailbox },
      { name: "ARC-Seal", value: "i=3; a=rsa-sha256; d=google.com; s=arc; cv=pass; b=SyntheticSeal3" },
      { name: "ARC-Seal", value: "i=2; a=rsa-sha256; d=google.com; s=arc; cv=pass; b=SyntheticSeal2" },
      { name: "ARC-Seal", value: "i=1; a=rsa-sha256; d=google.com; s=arc; cv=none; b=SyntheticSeal1" },
      { name: "ARC-Message-Signature", value: "i=3; a=rsa-sha256; d=google.com; s=arc; b=SyntheticSignature3" },
      { name: "ARC-Message-Signature", value: "i=2; a=rsa-sha256; d=google.com; s=arc; b=SyntheticSignature2" },
      { name: "ARC-Message-Signature", value: "i=1; a=rsa-sha256; d=google.com; s=arc; b=SyntheticSignature1" },
      { name: "ARC-Authentication-Results", value: `i=3; mx.google.com; dmarc=pass header.from=${senderDomain}; dkim=pass header.i=@${senderDomain}` },
      { name: "ARC-Authentication-Results", value: `i=2; mx.google.com; dmarc=pass header.from=${senderDomain}; dkim=pass header.i=@${senderDomain}` },
      { name: "ARC-Authentication-Results", value: `i=1; mx.google.com; dmarc=pass header.from=${senderDomain}; dkim=pass header.i=@${senderDomain}` },
    );
    expect(matchRecoveryEmail(workdayScope, forwarded, sharedMailbox)?.sender).toBe(`${localPart}@${senderDomain}`);
    // A sender allowlist alone is insufficient: the same authentic Workday
    // message cannot satisfy a ticket whose portal is from another ATS.
    expect(matchRecoveryEmail({ ...workdayScope, portalDomain: "careers.paycomonline.net" }, forwarded, sharedMailbox)).toBeNull();

    const wrongForwardTarget = structuredClone(forwarded);
    setHeader(wrongForwardTarget, "X-Forwarded-To", "other@agency.example.test");
    expect(matchRecoveryEmail(workdayScope, wrongForwardTarget, sharedMailbox)).toBeNull();
    const missingCandidateDelivery = structuredClone(forwarded);
    (missingCandidateDelivery.payload!.headers as { name: string; value: string }[]).splice(
      (missingCandidateDelivery.payload!.headers as { name: string; value: string }[]).findIndex(h => h.name === "Delivered-To"), 1);
    expect(matchRecoveryEmail(workdayScope, missingCandidateDelivery, sharedMailbox)).toBeNull();
    const failedChain = structuredClone(forwarded);
    const finalSeal = (failedChain.payload!.headers as { name: string; value: string }[]).find(h => h.name === "ARC-Seal")!;
    finalSeal.value = finalSeal.value.replace("cv=pass", "cv=fail");
    expect(matchRecoveryEmail(workdayScope, failedChain, sharedMailbox)).toBeNull();
    const unauthenticatedOriginal = structuredClone(forwarded);
    const originalAar = (unauthenticatedOriginal.payload!.headers as { name: string; value: string }[])
      .find(h => h.name === "ARC-Authentication-Results" && h.value.startsWith("i=1;"))!;
    originalAar.value = originalAar.value.replace(`dmarc=pass header.from=${senderDomain}`, "dmarc=fail header.from=unknown.test");
    expect(matchRecoveryEmail(workdayScope, unauthenticatedOriginal, sharedMailbox)).toBeNull();
    const unlistedSender = structuredClone(forwarded);
    setHeader(unlistedSender, "From", "no-reply@unknown-ats.example.test");
    expect(matchRecoveryEmail(workdayScope, unlistedSender, sharedMailbox)).toBeNull();
  });

  it.each([
    ["otp.workday.com", "acme.myworkdayjobs.com", "careers.paycomonline.net"],
    ["myworkday.com", "acme.myworkdayjobs.com", "careers.paycomonline.net"],
    ["paycomonline.com", "careers.paycomonline.net", "acme.myworkdayjobs.com"],
    ["notifications.ukg.net", "recruiting.ultipro.com", "careers-acme.icims.com"],
    ["icims.com", "careers-acme.icims.com", "recruiting.ultipro.com"],
  ])("binds forwarded sender %s only to its ATS host family", (sender, portal, wrongPortal) => {
    expect(forwardedSenderMatchesPortal(sender, portal)).toBe(true);
    expect(forwardedSenderMatchesPortal(sender, wrongPortal)).toBe(false);
  });

  it.each(["alert.refer.io", "bureauveritas.com"])("keeps sender %s unmapped pending evidence", sender => {
    expect(forwardedSenderMatchesPortal(sender, "acme.myworkdayjobs.com")).toBe(false);
  });

  it("does not extend Workday's candidate mail domain to look-alikes or subdomains", () => {
    for (const sender of ["mail.myworkday.com", "myworkday.com.evil.test", "notmyworkday.com"])
      expect(forwardedSenderMatchesPortal(sender, "acme.myworkdayjobs.com")).toBe(false);
  });

  it("rejects a Paycom sender for a Workday ticket", () => {
    expect(forwardedSenderMatchesPortal("paycomonline.com", "acme.myworkdayjobs.com")).toBe(false);
  });

  it.each([
    ["candidate mismatch", (m: MetadataMessage) => setHeader(m, "To", "other@jobs.example.test")],
    ["forwarded delivery", (m: MetadataMessage) => setHeader(m, "Delivered-To", "shared@example.test")],
    ["sender lookalike", (m: MetadataMessage) => setHeader(m, "From", "no-reply@jobs.example.test.evil.test")],
    ["unsigned recipient", (m: MetadataMessage) => setHeader(m, "DKIM-Signature", "v=1; d=jobs.example.test; s=mail; b=AbcDef12more; h=From:Subject:Date")],
    ["failed authentication", (m: MetadataMessage) => setHeader(m, "Authentication-Results", "mx.google.com; dmarc=fail header.from=jobs.example.test; dkim=pass header.i=@jobs.example.test header.s=mail header.b=AbcDef12")],
    ["OTP in subject", (m: MetadataMessage) => setHeader(m, "Subject", "Password reset code 123456")],
    ["reset link in subject", (m: MetadataMessage) => setHeader(m, "Subject", "Password reset https://jobs.example.test/reset?token=secret")],
    ["too late", (m: MetadataMessage) => { m.internalDate = String(Date.parse(requestedAt) + 31 * 60_000); }],
    ["forwarded marker", (m: MetadataMessage) => (m.payload!.headers as { name: string; value: string }[]).push({ name: "X-Forwarded-To", value: mail })],
  ] as const)("rejects %s", (_name, alter) => {
    const m = message(); alter(m);
    expect(matchRecoveryEmail(scope, m, mail)).toBeNull();
  });
});

describe("ticket-scoped Gmail lookup", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(queryOne).mockResolvedValue({ candidate_id: candidateId,
      job_url: "https://jobs.example.test/openings/123", portal_origin: "https://jobs.example.test",
      portal_key: "https://jobs.example.test/unmapped", login_email: mail,
      event_type: "reset_submitted", occurred_at: requestedAt, identity_matched: true });
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue({ id: mailboxAccountId, candidate_id: candidateId,
      email: mail, status: "active", access_token: "fixture", refresh_token: null, token_expires_at: null,
      scopes: [], gmail_history_id: null, gmail_backfill_page_token: null, gmail_backfill_complete: false });
    vi.mocked(ensureFreshAccessToken).mockResolvedValue("fixture");
  });

  it("does not search an unmapped portal or mismatched account observation", async () => {
    expect(await locateEmployerAccountRecoveryEmail({ ticketId, sourceObservationId, mailboxAccountId })).toEqual({ status: "unverified" });
    expect(gmailFetch).not.toHaveBeenCalled();
  });

  it("allows the configured shared Gmail mailbox to locate a candidate-bound reset", async () => {
    vi.mocked(queryOne).mockResolvedValue({ candidate_id: candidateId,
      job_url: "https://acme.myworkdayjobs.com/en-US/job/123", portal_origin: "https://acme.myworkdayjobs.com",
      portal_key: "https://acme.myworkdayjobs.com", login_email: "one@acme.myworkdayjobs.com",
      event_type: "reset_submitted", occurred_at: requestedAt, identity_matched: true });
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue({ id: mailboxAccountId, candidate_id: null,
      email: "mail.skarion@gmail.com", status: "active", access_token: "fixture", refresh_token: null,
      token_expires_at: null, scopes: [], gmail_history_id: null, gmail_backfill_page_token: null, gmail_backfill_complete: false });
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue({ id: mailboxAccountId } as never);
    vi.mocked(gmailFetch).mockResolvedValue(Response.json({ messages: [] }));
    expect(await locateEmployerAccountRecoveryEmail({ ticketId, sourceObservationId, mailboxAccountId })).toEqual({ status: "unverified" });
    expect(gmailFetch).toHaveBeenCalledTimes(1);
    expect(new URL(String(vi.mocked(gmailFetch).mock.calls[0][0]), "https://gmail.test").searchParams.get("q"))
      .toContain("to:one@acme.myworkdayjobs.com");

    // Gmail's real answer when nothing matches has no body at all. It means no mail, not a failed check.
    vi.mocked(gmailFetch).mockResolvedValue(new Response(null, { status: 204 }));
    const trace: unknown[] = [];
    expect(await locateEmployerAccountRecoveryEmail({ ticketId, sourceObservationId, mailboxAccountId }, entry => trace.push(entry))).toEqual({ status: "unverified" });
    expect(trace).toEqual([{ listed: 0 }]);
  });

  it("counts forwarded mail per address without opening a message", async () => {
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue({ id: mailboxAccountId, status: "active" } as never);
    const usable = { id: mailboxAccountId, status: "active", access_token: "fixture" };
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(usable as never);
    vi.mocked(ensureFreshAccessToken).mockResolvedValue("fixture");
    vi.mocked(gmailFetch).mockResolvedValueOnce(Response.json({ messages: [{ id: "a1" }, { id: "a2" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 })).mockRejectedValueOnce(new Error("provider text"));
    expect(await countForwardedMail(["one@example.test", "two@example.test", "three@example.test", "not an address"], 30)).toEqual([2, 0, null, null]);
    expect(ensureFreshAccessToken).toHaveBeenCalledWith(usable);
    expect(vi.mocked(gmailFetch).mock.calls.every(([path]) => path.startsWith("/messages?"))).toBe(true);
    const searched = () => new URLSearchParams(vi.mocked(gmailFetch).mock.calls.at(-1)![0].split("?")[1]).get("q");
    await countForwardedMail(["one@example.test"], 365, "acme");
    expect(searched()).toBe('deliveredto:one@example.test newer_than:365d "acme"');
    await countForwardedMail(["one@example.test"], 365, 'acme" OR from:x');
    expect(searched()).toBe("deliveredto:one@example.test newer_than:365d");
  });

  it("traces recent account mail with its folder and a masked subject only", async () => {
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue({ id: mailboxAccountId, status: "active" } as never);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue({ id: mailboxAccountId, status: "active", access_token: "fixture" } as never);
    vi.mocked(ensureFreshAccessToken).mockResolvedValue("fixture");
    vi.mocked(gmailFetch).mockResolvedValueOnce(Response.json({ messages: [{ id: "a1" }] }))
      .mockResolvedValueOnce(Response.json({ id: "a1", internalDate: String(Date.parse(requestedAt)), labelIds: ["SPAM"], payload: { headers: [
        { name: "From", value: "Acme <acme@otp.workday.com>" }, { name: "Subject", value: "Verify your candidate account Jane 123456" }] } }));
    const found = await traceAccountMail("one@example.test", "acme");
    expect(found).toEqual([{ from: "otp.workday.com", subject: "Verify your candidate account xxxx 999999", at: requestedAt, folder: "spam" }]);
    const [list, metadata] = vi.mocked(gmailFetch).mock.calls.slice(-2).map(([path]) => new URLSearchParams(path.split("?")[1]));
    expect(list.get("includeSpamTrash")).toBe("true");
    expect(metadata.get("format")).toBe("metadata");
    expect(await traceAccountMail("one@example.test", 'acme" OR from:x')).toBeNull();
    const queryFor = async (only: "verification" | "employer" | "newest") => {
      vi.mocked(gmailFetch).mockClear();
      await traceAccountMail("one@example.test", "acme", only);
      return new URLSearchParams(vi.mocked(gmailFetch).mock.calls[0][0].split("?")[1]).get("q");
    };
    const to = "{deliveredto:one@example.test to:one@example.test} ";
    expect(await queryFor("verification")).toBe(to + "from:otp.workday.com newer_than:365d");
    expect(await queryFor("employer")).toBe(to + '"acme" newer_than:365d');
    expect(await queryFor("newest")).toBe(to + "newer_than:365d");
    // Never the newest mail of the whole mailbox.
    expect(await traceAccountMail(undefined, "acme", "newest")).toBeNull();
  });

  it("uses Gmail metadata only and abstains on ambiguous results", async () => {
    vi.mocked(queryOne).mockResolvedValue({ candidate_id: candidateId,
      job_url: "https://acme.myworkdayjobs.com/en-US/job/123", portal_origin: "https://acme.myworkdayjobs.com",
      portal_key: "https://acme.myworkdayjobs.com", login_email: "one@acme.myworkdayjobs.com",
      event_type: "reset_submitted", occurred_at: requestedAt, identity_matched: true });
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue({ id: mailboxAccountId, candidate_id: candidateId,
      email: "one@acme.myworkdayjobs.com", status: "active", access_token: "fixture", refresh_token: null,
      token_expires_at: null, scopes: [], gmail_history_id: null, gmail_backfill_page_token: null, gmail_backfill_complete: false });
    vi.mocked(gmailFetch).mockImplementation(async path => {
      if (path.startsWith("/messages?")) return Response.json({ messages: [{ id: "a1b2c3" }, { id: "a1b2c4" }] });
      const url = new URL(path, "https://gmail.test");
      expect(url.searchParams.get("format")).toBe("metadata");
      expect(url.searchParams.getAll("metadataHeaders")).not.toContain("Body");
      const m = message(); m.id = url.pathname.split("/").at(-1);
      setHeader(m, "Delivered-To", "one@acme.myworkdayjobs.com");
      setHeader(m, "To", "one@acme.myworkdayjobs.com");
      setHeader(m, "From", "no-reply@acme.myworkdayjobs.com");
      setHeader(m, "Authentication-Results", "mx.google.com; dmarc=pass header.from=acme.myworkdayjobs.com; dkim=pass header.i=@acme.myworkdayjobs.com header.s=mail header.b=AbcDef12");
      setHeader(m, "DKIM-Signature", "v=1; d=acme.myworkdayjobs.com; s=mail; b=AbcDef12more; h=From:To:Subject:Date");
      return Response.json(m);
    });
    expect(await locateEmployerAccountRecoveryEmail({ ticketId, sourceObservationId, mailboxAccountId })).toEqual({ status: "unverified" });
    expect(gmailFetch).toHaveBeenCalledTimes(3);
  });

  it("returns one unique match and refuses an incomplete Gmail page", async () => {
    vi.mocked(queryOne).mockResolvedValue({ candidate_id: candidateId,
      job_url: "https://jobs.ashbyhq.com/acme/role-1", portal_origin: "https://jobs.ashbyhq.com",
      portal_key: "https://jobs.ashbyhq.com/acme", login_email: "one@jobs.ashbyhq.com",
      event_type: "reset_submitted", occurred_at: requestedAt, identity_matched: true });
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue({ id: mailboxAccountId, candidate_id: candidateId,
      email: "one@jobs.ashbyhq.com", status: "active", access_token: "fixture", refresh_token: null,
      token_expires_at: null, scopes: [], gmail_history_id: null, gmail_backfill_page_token: null, gmail_backfill_complete: false });
    vi.mocked(gmailFetch).mockImplementation(async path => {
      if (path.startsWith("/messages?")) {
        const q = new URL(path, "https://gmail.test").searchParams.get("q")!;
        expect(q).toContain("to:one@jobs.ashbyhq.com");
        expect(q).toContain("after:");
        return Response.json({ messages: [{ id: "a1b2c3" }] });
      }
      expect(path).toContain("format=metadata");
      const m = message();
      setHeader(m, "Delivered-To", "one@jobs.ashbyhq.com");
      setHeader(m, "To", "one@jobs.ashbyhq.com");
      setHeader(m, "From", "no-reply@jobs.ashbyhq.com");
      setHeader(m, "Authentication-Results", "mx.google.com; dmarc=pass header.from=jobs.ashbyhq.com; dkim=pass header.i=@jobs.ashbyhq.com header.s=mail header.b=AbcDef12");
      setHeader(m, "DKIM-Signature", "v=1; d=jobs.ashbyhq.com; s=mail; b=AbcDef12more; h=From:To:Subject:Date");
      return Response.json(m);
    });
    const target = { ticketId, sourceObservationId, mailboxAccountId };
    expect(await locateEmployerAccountRecoveryEmail(target)).toEqual({ status: "verified", evidence: {
      gmailMessageId: "a1b2c3", mailboxAccountId, ticketId, sourceObservationId,
      portalDomain: "jobs.ashbyhq.com", recipient: "one@jobs.ashbyhq.com",
      sender: "no-reply@jobs.ashbyhq.com", subject: "password_reset", receivedAt: "2026-12-10T15:01:00.000Z",
    } });
    vi.mocked(gmailFetch).mockResolvedValue(Response.json({ messages: [{ id: "a1b2c3" }], nextPageToken: "more" }));
    expect(await locateEmployerAccountRecoveryEmail(target)).toEqual({ status: "unverified" });
  });
});
