// Shared by the server gate and the screens: why adding a ticket needs a signature, and how it reads.

import { AE_QUEUE_LABEL, isAeQueueStage } from "./museQueue";

export type DuplicateTicket = {
  candidateId: string;
  candidateName: string | null;
  applicationId: string;
  appNumber: number | null;
  title: string | null;
  company: string | null;
  stage: string | null;
};

export const TICKET_WARNING_CODE = "ticket_warning";

export function describeDuplicate(d: DuplicateTicket): string {
  const number = d.appNumber ? `#${d.appNumber}` : "a ticket";
  return `${d.candidateName ?? "This candidate"} already has ${number}: ${d.title ?? "untitled"} at ${d.company ?? "unknown company"}${d.stage ? ` (${isAeQueueStage(d.stage) ? AE_QUEUE_LABEL : d.stage.replace(/_/g, " ")})` : ""}`;
}

export function describeLargeCompany(company: string): string {
  return `${company} is on the very large company list, which we do not apply to`;
}

/** The typed name must be the signed-in person's own name, ignoring case and extra spaces. */
export function signatureMatches(signature: unknown, signerName: string): boolean {
  const clean = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  return typeof signature === "string" && clean(signerName) !== "" && clean(signature) === clean(signerName);
}
