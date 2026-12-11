import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { locateEmployerAccountRecoveryEmail } from "@/server/services/employerAccountRecoveryEmailLocator";

export const dynamic = "force-dynamic";

/** Staff-only lookup of metadata for one account event on one application ticket. */
export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    const url = new URL(request.url);
    const allowed = new Set(["sourceObservationId", "mailboxAccountId"]);
    const sourceIds = url.searchParams.getAll("sourceObservationId");
    const accountIds = url.searchParams.getAll("mailboxAccountId");
    if (!isApplicationFactUuid(params.id) || sourceIds.length !== 1 || accountIds.length !== 1 ||
        [...url.searchParams.keys()].some(key => !allowed.has(key)) ||
        !isApplicationFactUuid(sourceIds[0]) || !isApplicationFactUuid(accountIds[0])) {
      throw new BrowserWorkerQueueError(400, "An exact ticket, source observation, and mailbox account are required.");
    }
    const result = await locateEmployerAccountRecoveryEmail({ ticketId: params.id,
      sourceObservationId: sourceIds[0], mailboxAccountId: accountIds[0] });
    if (result.status !== "verified") return NextResponse.json({ status: result.status });
    // Project an allowlist so even an unexpected upstream field cannot expose
    // a body, one-time code, reset link, token, or raw provider subject.
    const e = result.evidence;
    const safeEmail = (value: string) => /^[a-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);
    if (e.ticketId !== params.id || e.sourceObservationId !== sourceIds[0] ||
        e.mailboxAccountId !== accountIds[0] || !/^[a-z0-9_-]{1,128}$/i.test(e.gmailMessageId) ||
        !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(e.portalDomain) ||
        !safeEmail(e.recipient) || !safeEmail(e.sender) ||
        !["password_reset", "email_verification"].includes(e.subject) ||
        !Number.isFinite(Date.parse(e.receivedAt))) return NextResponse.json({ status: "unverified" });
    return NextResponse.json({ status: "verified", evidence: {
      gmailMessageId: e.gmailMessageId, mailboxAccountId: e.mailboxAccountId,
      ticketId: e.ticketId, sourceObservationId: e.sourceObservationId,
      portalDomain: e.portalDomain, recipient: e.recipient, sender: e.sender,
      subject: e.subject, receivedAt: e.receivedAt,
    } });
  });
}
