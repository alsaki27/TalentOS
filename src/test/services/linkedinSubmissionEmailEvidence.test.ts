import { beforeEach, describe, expect, it, vi } from "vitest";
import { gmailFetch } from "@/lib/integrations/gmailApi";
import { listActiveSharedGmailAccount, getDecryptedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { ensureFreshAccessToken } from "@/server/services/gmailSyncService";
import { createLinkedInSubmissionEmailFinder, matchLinkedInSubmissionEmail } from "@/server/services/linkedinSubmissionEmailEvidence";

vi.mock("@/lib/integrations/gmailApi", () => ({ gmailFetch: vi.fn() }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: vi.fn(), getDecryptedGmailAccount: vi.fn() }));
vi.mock("@/server/services/gmailSyncService", () => ({ ensureFreshAccessToken: vi.fn() }));

const target = { candidateEmail: "one@example.com", jobUrl: "https://www.linkedin.com/jobs/view/987654321/", jobTitle: "Electrical Engineer", company: "Example Energy", authorizedAt: "2026-12-08T16:36:44.874Z", expiresAt: "2026-12-08T16:37:44.909Z" };
const shared = "owner@example.org";
const confirmedAt = "2026-12-08T16:36:50.000Z";
const receivedAt = "2026-12-08T16:37:00.000Z";
const text = "Your application was sent to Example Energy\n\nElectrical Engineer\nExample Energy\nUnited States\nView job: https://www.linkedin.com/comm/jobs/view/987654321/?trackingId=abc\n\nSimilar jobs\nView job: https://www.linkedin.com/jobs/view/12345678/";
const body = (value: string) => ({ mimeType: "text/plain", body: { data: Buffer.from(value).toString("base64url") } });
function message() {
  return { id: "100abcd", internalDate: String(Date.parse(receivedAt)), labelIds: ["INBOX"], payload: { mimeType: "multipart/alternative", parts: [body(text)], headers: [
    { name: "Delivered-To", value: shared },
    { name: "Received", value: "from mail.example.net by mx.google.com with ESMTPS id m123" },
    { name: "Authentication-Results", value: "mx.google.com; dkim=pass header.i=@linkedin.com header.s=ln1 header.b=AbcDef17; dmarc=pass (p=reject) header.from=linkedin.com" },
    { name: "DKIM-Signature", value: "v=1; a=rsa-sha256; d=linkedin.com; s=ln1; h=From:To:Subject:Date:MIME-Version; b=AbcDef17ZHVtbXk=; bh=ZHVtbXk=" },
    { name: "From", value: "LinkedIn <jobs-noreply@linkedin.com>" },
    { name: "To", value: "Example Candidate <one@example.com>" },
    { name: "Subject", value: "Example, your application was sent to Example Energy" },
    { name: "Date", value: new Date(confirmedAt).toUTCString() },
  ] } };
}
type Message = ReturnType<typeof message>;
const match = (m: Message) => matchLinkedInSubmissionEmail(target, m, "mailbox", shared);
function editHeader(m: Message, key: string, change: (old: string) => string) {
  const h = m.payload.headers.find(v => v.name === key)!;
  h.value = change(h.value);
}

describe("LinkedIn Easy Apply delivery evidence", () => {
  it("accepts the authenticated primary job card; preserves distinct provider confirmation and receive times", () => {
    expect(match(message())).toEqual({ gmailMessageId: "100abcd", mailboxAccountId: "mailbox", jobId: "987654321", confirmedAt, receivedAt, timeSource: "signed_email_date" });
  });

  it("uses only the Gmail delivery time when there is no signed Date", () => {
    const m = message(); editHeader(m, "DKIM-Signature", s => s.replace(":Date", ""));
    expect(match(m)).toBeNull(); // A forwarded receipt needs its original signed date.
    editHeader(m, "Delivered-To", () => target.candidateEmail);
    const direct = () => matchLinkedInSubmissionEmail(target, m, "account", target.candidateEmail);
    expect(direct()).toMatchObject({ confirmedAt: receivedAt, receivedAt, timeSource: "gmail_received_at" });
    editHeader(m, "Date", () => "Fri, 04 Dec 2026 16:36:50 GMT");
    expect(direct()).toBeNull();
    m.payload.headers = m.payload.headers.filter(h => h.name !== "Date");
    m.internalDate = String(Date.parse(target.expiresAt) + 1);
    expect(direct()).toBeNull();
  });

  it("recognizes the forwarded receipt with Google's internal SMTP hop, external SMTPS hop and multiple recommended jobs", () => {
    const m = message();
    m.payload.headers.splice(1, 0, { name: "Received", value: "by 2002:ab::01 with SMTP id t1" });
    m.payload.headers[2].value = "from mail.example.google.com (example [2001:db8::1])\r\n by mx.google.com with SMTPS id second";
    const company = "Renewable Careers";
    editHeader(m, "Subject", () => `Candidate, your application was sent to ${company}`);
    m.payload.parts = [body(`Your application was sent to ${company}\n\nElectrical Engineer\n${company}\nOrlando, FL\nView job:\nhttps://www.linkedin.com/comm/jobs/view/4499284999/\n\nSuggested jobs\nView job: https://www.linkedin.com/comm/jobs/view/111/\nView job: https://www.linkedin.com/comm/jobs/view/222/`)];
    expect(matchLinkedInSubmissionEmail({ ...target, company, jobUrl: "https://www.linkedin.com/jobs/view/4499284999/" }, m, "mailbox", shared)).toMatchObject({ jobId: "4499284999" });
  });

  it.each<[string, (m: Message) => void]>([
    ["message not addressed to the candidate", m => editHeader(m, "To", () => "other@example.com")],
    ["candidate only in a second recipient", m => editHeader(m, "To", () => "other@example.com,one@example.com")],
    ["candidate in display name", m => editHeader(m, "To", () => "one@example.com <other@example.com>")],
    ["candidate plus alias", m => editHeader(m, "To", () => "one+alias@example.com")],
    ["wrong delivered mailbox", m => editHeader(m, "Delivered-To", () => "wrong@example.org")],
    ["different sender", m => editHeader(m, "From", () => "jobs-noreply@linkedin.com.invalid")],
    ["unsigned or substituted DKIM identity", m => editHeader(m, "Authentication-Results", s => s.replace("@linkedin.com", "@elsewhere.test"))],
    ["recipient not in DKIM signature", m => editHeader(m, "DKIM-Signature", s => s.replace(":To", ""))],
    ["partial-body DKIM signature", m => editHeader(m, "DKIM-Signature", s => s + "; l=24")],
    ["a different passing signature", m => editHeader(m, "DKIM-Signature", s => s.replace("AbcDef17", "newPrefix"))],
    ["ambiguous authenticated-signature identifier", m => m.payload.headers.push({...m.payload.headers.find(h => h.name === "DKIM-Signature")!})],
    ["failed DMARC", m => editHeader(m, "Authentication-Results", s => s.replace("dmarc=pass", "dmarc=fail"))],
    ["forged authentication trace", m => editHeader(m, "Received", () => "by untrusted.example with ESMTP")],
    ["authentication copied from a previous MX hop", m => m.payload.headers.splice(1, 0, { name: "Received", value: "from foreign.example by mx.google.com with SMTPS id genuine" })],
    ["only an upstream authentication result passes", m => m.payload.headers.unshift({ name: "Authentication-Results", value:"mx.google.com; dkim=fail" })],
    ["a duplicate original To", m => m.payload.headers.push({ name: "To", value: "forwarded@example.org" })],
    ["an unsigned second Date", m => m.payload.headers.push({ name: "Date", value: new Date().toUTCString() })],
    ["too early", m => editHeader(m, "Date", () => "Tue, 08 Dec 2026 16:36:40 GMT")],
    ["outside worker attempt", m => editHeader(m, "Date", () => "Tue, 08 Dec 2026 16:37:46 GMT")],
    ["unexpected Gmail delivery delay", m => { m.internalDate = String(Date.parse(confirmedAt) + 2 * 86400_000); }],
    ["same position but a different primary posting", m => { m.payload.parts = [body(text.replace("/987654321/", "/11111/") + "\nView job: " + target.jobUrl)]; }],
    ["an employer lookalike domain", m => { m.payload.parts = [body(text.replace("www.linkedin.com", "linkedin.com.example.org"))]; }],
    ["application to a different company", m => editHeader(m, "Subject", () => "Example, your application was sent to Other")],
    ["job title only in recommendations", m => { m.payload.parts = [body(text.replace("Electrical Engineer", "Lead Engineer") + target.jobTitle)]; }],
    ["a copied or manually forwarded message", m => editHeader(m, "Subject", s => "Fwd: " + s)],
    ["an attached confirmation email", m => { m.payload.mimeType = "message/rfc822"; }],
    ["an outgoing draft", m => m.labelIds.push("DRAFT")],
  ])("abstains for %s", (_name, change) => {
    const m = message(); change(m); expect(match(m)).toBeNull();
  });
});

describe("scoped Gmail discovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const account = { id: "account", email: shared, candidate_id: null, scopes: [], access_token:"fixture", refresh_token: null, token_expires_at: null, status: "active" as const, gmail_history_id:null, gmail_backfill_page_token:null, gmail_backfill_complete:false };
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(account);
    vi.mocked(getDecryptedGmailAccount).mockResolvedValue(account);
    vi.mocked(ensureFreshAccessToken).mockResolvedValue("fixture");
  });
  it("queries only the original recipient, one sender, subject and bounded window; requires a unique match", async () => {
    vi.mocked(gmailFetch).mockImplementation(async path => {
      const url = new URL(path, "https://example.test");
      if (url.pathname === "/messages") {
        expect(url.searchParams.get("q")).toContain("from:jobs-noreply@linkedin.com to:one@example.com");
        expect(url.searchParams.get("q")).toMatch(/after:\d+ before:\d+/);
        return Response.json({ messages: [{id:"ab01"}, {id:"ab02"}] });
      }
      return Response.json({ ...message(), id: url.pathname.split("/").at(-1) });
    });
    const find = await createLinkedInSubmissionEmailFinder();
    expect(await find(target)).toBeNull();
    expect(gmailFetch).toHaveBeenCalledTimes(3);
  });
  it("leaves a paginated or inaccessible mailbox alone", async () => {
    vi.mocked(gmailFetch).mockResolvedValue(Response.json({nextPageToken:"more", messages:[{id:"ab01"}]}));
    expect(await (await createLinkedInSubmissionEmailFinder())(target)).toBeNull();
    vi.mocked(listActiveSharedGmailAccount).mockResolvedValue(null);
    expect(await (await createLinkedInSubmissionEmailFinder())(target)).toBeNull();
    expect(gmailFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed recipient or a non-LinkedIn posting before searching the mailbox", async () => {
    const find = await createLinkedInSubmissionEmailFinder();
    expect(await find({ ...target, candidateEmail: "another@example.test OR from:anyone" })).toBeNull();
    expect(await find({ ...target, jobUrl: "https://other.example/jobs/view/987654321/" })).toBeNull();
    expect(gmailFetch).not.toHaveBeenCalled();
  });
});
