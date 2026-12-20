"use client";

import { useState, type ReactNode } from "react";
import { NotificationDestination, notificationHref } from "./NotificationDestination";
import { refreshNotices, type StaffNotice } from "./useNotificationFeed";

// A claim is always an explicit click, never a link prefetch or an effect.
export function NoticeAction({ notice, className, onClick, children }: {
  notice: StaffNotice; className: string; onClick: () => void; children: ReactNode;
}) {
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const href = notificationHref(notice);
  if (!notice.claimTicket) {
    return <NotificationDestination href={href} className={className} onClick={onClick}>{children}</NotificationDestination>;
  }
  async function claim() {
    if (pending || !notice.claimTicket) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/ae-assist/answer-tickets/"+encodeURIComponent(notice.claimTicket)+"/claim",{
        method:"POST",headers:{"Content-Type":"application/json","x-notification-id":notice.id},body:"{}",
      });
      if (!response.ok || (await response.json()).applicationId !== notice.claimTicket) {
        setError("This ticket changed. Check the latest alert.");
        refreshNotices();
        return;
      }
      const target = new URL(href,window.location.origin);
      if (target.origin !== window.location.origin || !target.pathname.startsWith("/candidates/") ||
        target.searchParams.get("aiApplyTicket") !== notice.claimTicket) {
        setError("Claimed. Open AE Assist to continue.");
        refreshNotices();
        return;
      }
      onClick();
      window.location.assign(target.href);
    } catch {
      setError("Could not confirm the claim. Check AE Assist before retrying.");
      refreshNotices();
    } finally { setPending(false); }
  }
  return <>
    <button type="button" className={className} disabled={pending} onClick={claim}>
      {pending ? "Claiming…" : children}
    </button>
    {error && <span role="alert" className="text-xs text-danger">{error}</span>}
  </>;
}
