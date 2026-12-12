import Link from "next/link";

export interface RecoveryLookupObservation {
  id: string; event_type: string; login_email: string; identity_matched: boolean;
}
export function RecoveryEmailLookup({ candidateId, observation, portalOrigin }: {
  candidateId: string; observation: RecoveryLookupObservation | undefined; portalOrigin: string;
}) {
  if (!observation?.identity_matched ||
      !["signup_submitted", "reset_submitted"].includes(observation.event_type)) return null;
  let sender = "";
  try {
    const url = new URL(portalOrigin);
    if (url.protocol !== "https:") return null;
    sender = url.hostname;
  } catch { return null; }
  const query = new URLSearchParams({ candidateId, search: sender });

  return <div aria-label="Recovery email lookup">
    <p>Open the candidate’s messages in TalentOS and review the portal email yourself.</p>
    <Link href={`/inbox?${query.toString()}`}>Open matching email in TalentOS inbox</Link>
  </div>;
}
