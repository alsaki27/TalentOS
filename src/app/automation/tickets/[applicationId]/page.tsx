"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { TicketJourney } from "@/lib/automationJourneyTypes";
import { TicketJourneyView } from "./TicketJourneyView";

export default function TicketJourneyPage() {
  const params = useParams<{ applicationId: string }>();
  const applicationId = params?.applicationId ?? "";
  const [journey, setJourney] = useState<TicketJourney | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!applicationId) return;
    const controller = new AbortController();
    setJourney(null);
    setError(null);
    fetch(`/api/automation/tickets/${encodeURIComponent(applicationId)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => ({})) as { journey?: TicketJourney; error?: string };
        if (!response.ok || !body.journey) throw new Error(body.error || "Ticket journey is unavailable.");
        setJourney(body.journey);
      })
      .catch((reason: unknown) => {
        if ((reason as { name?: string })?.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "Ticket journey is unavailable.");
      });
    return () => controller.abort();
  }, [applicationId]);

  return <TicketJourneyView journey={journey} error={error} loading={!journey && !error} />;
}
