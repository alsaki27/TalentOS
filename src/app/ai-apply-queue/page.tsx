"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { QueueLink } from "./QueueLink";
import { SavedTickets, ticketQueueHref, type TicketQueueConfig } from "./TicketQueue";
import styles from "./queue.module.css";
import { Workers } from "./Workers";

const config: TicketQueueConfig = {
  base: "/ai-apply-queue",
  title: "AI Apply Queue",
  storagePrefix: "talentos:ai-apply:activity-date:",
  linkedView: "ai_apply_history",
  views: [
    { tab: "all-activity", view: "ai_apply_open", count: "open", label: "Open", empty: "No open tickets." },
    { tab: "in-progress", view: "ai_apply", count: "inProgress", label: "In progress", empty: "No tickets are waiting or running." },
    { tab: "needs-attention", view: "ai_apply_attention", count: "needsAttention", label: "Needs attention", empty: "No tickets need staff action." },
    { tab: "applied", view: "ai_apply_applied", count: "applied", label: "Applied", empty: "No applied tickets yet." },
  ],
};

export default function AiApplyQueuePage() {
  return <Suspense fallback={<p className={styles.empty} role="status">Loading AI Apply Queue…</p>}><QueueActivity /></Suspense>;
}

function QueueActivity() {
  const params = useSearchParams();
  if (params.get("tab") === "workers") {
    const filters = parseAiApplyQueueFilters(new URLSearchParams(params.toString()));
    const query = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value && key !== "activityZone") as [string, string][]).toString();
    return <Workers navigation={<nav className={styles.tabs} aria-label="AI Apply Queue views">
      {config.views.map(item => <QueueLink key={item.tab} href={ticketQueueHref(config.base, item.tab, query)}>{item.label}</QueueLink>)}
      <QueueLink href="/ai-apply-queue?tab=workers" aria-current="page">Workers</QueueLink>
    </nav>} />;
  }
  return <SavedTickets config={config} />;
}
