"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { activityClock } from "@/lib/aiApplyStaffTime";

type Props = { applicationId: string; runId?: string | null; as?: "article" | "div"; className: string; children: ReactNode };

// Only one ticket can own a focused work interval within this document.
let finishFocused: (() => void) | undefined;

export function StaffWorkSurface({ applicationId, runId, as: Tag = "div", className, children }: Props) {
  const element = useRef<HTMLElement | null>(null);
  const enabled = process.env.NEXT_PUBLIC_AI_APPLY_STAFF_TIME === "true" && !!runId;
  useEffect(() => {
    const el = element.current;
    if (!el || !enabled || !runId) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const clock = activityClock((start,end) => {
      if (!globalThis.crypto?.randomUUID) return;
      const body = JSON.stringify({ id: crypto.randomUUID(), runId, start, end });
      void fetch(`/api/ai-apply-queue/${encodeURIComponent(applicationId)}/staff-time`, {
        method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body,
      }).catch(() => undefined);
    });
    function stop() {
      clearTimeout(idle);
      clock.stop();
      if (finishFocused === stop) finishFocused = undefined;
    }
    function touch(event: Event) {
      if (!event.isTrusted || document.hidden || !document.hasFocus()) return;
      if (finishFocused !== stop) finishFocused?.();
      finishFocused = stop;
      clock.touch(Date.now());
      clearTimeout(idle);
      idle = setTimeout(stop,30000);
    }
    function outside(event: Event) {
      if (finishFocused === stop && event.target instanceof Node && !el?.contains(event.target)) stop();
    }
    const events = ["pointerdown","keydown","wheel"];
    for (const kind of events) el.addEventListener(kind,touch,true);
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside,true);
    document.addEventListener("visibilitychange",stop);
    window.addEventListener("blur",stop);
    window.addEventListener("pagehide",stop);
    return () => {
      stop();
      for (const kind of events) el.removeEventListener(kind,touch,true);
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("focusin",outside,true);
      document.removeEventListener("visibilitychange",stop);
      window.removeEventListener("blur",stop);
      window.removeEventListener("pagehide",stop);
    };
  }, [applicationId, runId, enabled]);
  return <Tag className={className} ref={node => { element.current = node; }}>
    {enabled && <small>Staff timing pilot · Active time on this ticket is measured. Entered text is excluded.</small>}
    {children}
  </Tag>;
}
