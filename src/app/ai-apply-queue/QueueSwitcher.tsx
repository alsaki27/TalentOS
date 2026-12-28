"use client";

import { useRouter } from "next/navigation";

const queues = [
  ["/ai-apply-queue", "AI Apply workers"],
  ["/ai-apply-queue/muse", "Muse Apply Queue"],
  ["/ai-apply-queue/ae", "Application Engineer (AE) Queue"],
] as const;

/** The dropdown that switches between the three AI apply queues. */
export function QueueSwitcher({ current }: { current: (typeof queues)[number][0] }) {
  const router = useRouter();
  return <label style={{ display: "inline-flex", alignItems: "center", gap: ".5rem" }}>
    Queue
    <select className="input" style={{ width: "auto" }} value={current} onChange={event => router.push(event.target.value)}>
      {queues.map(([href, label]) => <option key={href} value={href}>{label}</option>)}
    </select>
  </label>;
}
