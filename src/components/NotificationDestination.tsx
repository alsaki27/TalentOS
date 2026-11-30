import Link from "next/link";
import type { ReactNode } from "react";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";

export function notificationHref({link, entity_type, entity_id}: {
  link: string | null; entity_type: string | null; entity_id: string | null;
}): string {
  if (link) return link;
  if (!entity_id) return "#";
  if (entity_type === "candidate") return `/candidates/${encodeURIComponent(entity_id)}`;
  if (entity_type === "job") return `/jobs/${encodeURIComponent(entity_id)}`;
  if (entity_type === "application") {
    return isApplicationFactUuid(entity_id) ? `/application-queue?applicationId=${entity_id}` : "/application-queue";
  }
  return "#";
}

export function NotificationDestination({ href, className, onClick, children }: {
  href: string; className: string; onClick?: () => void; children: ReactNode;
}) {
  // Navigating between questions on the same candidate must emit a real hashchange.
  if (href.startsWith("/candidates/") && href.includes("aiApplyTicket=")) {
    return <a href={href} className={className} onClick={onClick}>{children}</a>;
  }
  return <Link href={href} className={className} onClick={onClick}>{children}</Link>;
}
