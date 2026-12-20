"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type StaffNotice = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  entity_type: string | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
  claimTicket?: string;
};

export const isAttention = (n: StaffNotice) => n.entity_type?.startsWith("ai_apply_attention:") === true;
export const isSolved = (n: StaffNotice) => isAttention(n) && n.type === "success";
export const FEED_CHANGE = "talentos-notifications-changed";
export const refreshNotices = () => window.dispatchEvent(new Event(FEED_CHANGE));

const empty = { popupCount: 0, available: false, notifications: [] as StaffNotice[], popup: [] as StaffNotice[], solved: [] as StaffNotice[], total: 0 };

// The two responsive bells, popup, and history share a single connection per tab.
export function useNotificationFeed(enabled: boolean, ai: boolean) {
  const [feed, setFeed] = useState(empty);
  const [loading, setLoading] = useState(false);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) { setFeed(empty); return; }
    let stopped = false;
    let controller: AbortController | undefined;
    let stream: EventSource | undefined;
    let connected = false;
    let pending = false;
    let lastRefresh = 0;
    let watched: string[] = [];

    async function load() {
      if (stopped || document.hidden) return;
      if (controller) { pending = true; return; }
      lastRefresh = Date.now();
      controller = new AbortController();
      try {
        const params = new URLSearchParams({page:"1",pageSize:"10",unread:"1",popup:"1"});
        for (const id of watched) params.append("watch",id);
        const response = await fetch("/api/notifications?"+params.toString(), {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Notification feed unavailable");
        const data = await response.json();
        if (!stopped && !pending) {
          const popup: StaffNotice[] = ai ? (data.popup ?? []).filter((n:StaffNotice) =>
            isAttention(n) && !n.read_at && !isSolved(n)).slice(0,4) : [];
          watched = popup.map(n=>n.id);
          setFeed({notifications:data.notifications ?? [],total:data.total ?? 0,available:true,
            popupCount:ai ? Math.max(popup.length,Number(data.popupCount) || 0) : 0,
            solved: ai ? (data.solved ?? []).filter(isSolved).slice(0,4) : [],
            popup});
          lastRefresh = Date.now();
        }
      } catch {
        // Fail closed rather than keeping a possibly reassigned ticket on screen.
        if (!stopped) { connected = false; setFeed(empty); }
      } finally {
        controller = undefined;
        if (pending && !stopped) { pending = false; void load(); }
      }
    }
    reload.current = load;
    function reconnect() {
      if (document.hidden) {
        stream?.close();
        stream = undefined;
        connected = false;
        controller?.abort();
        setFeed(empty);
        return;
      }
      void load();
      if (ai && !stream && typeof EventSource !== "undefined") {
        stream = new EventSource("/api/notifications/stream");
        stream.onmessage = () => { connected = true; refreshNotices(); };
        stream.onerror = () => { connected = false; };
      }
    }
    reconnect();
    const timer = setInterval(() => {
      // Recover missed events, timer-based queue stops and connections blocked by proxies.
      if (!document.hidden && Date.now()-lastRefresh >= (connected ? 30_000 : ai ? 5_000 : 10_000)) {
        lastRefresh = Date.now();
        refreshNotices();
      }
    }, 2500);
    window.addEventListener(FEED_CHANGE,load);
    window.addEventListener("focus",reconnect);
    document.addEventListener("visibilitychange",reconnect);
    return () => {
      stopped = true;
      controller?.abort();
      stream?.close();
      clearInterval(timer);
      window.removeEventListener(FEED_CHANGE,load);
      window.removeEventListener("focus",reconnect);
      document.removeEventListener("visibilitychange",reconnect);
    };
  }, [enabled,ai]);

  const mark = useCallback(async (id?:string) => {
    if (!id) setLoading(true);
    try {
      const endpoint = id ? encodeURIComponent(id)+"/read" : "mark-all-read";
      const result = await fetch("/api/notifications/"+endpoint,{method:"POST",cache:"no-store",keepalive:true});
      if (result.ok) {
        setFeed(previous => id ? {
          solved:previous.solved,available:previous.available,
          popupCount:Math.max(0,previous.popupCount - Number(previous.popup.some(n=>n.id===id))),
          notifications:previous.notifications.filter(n => n.id !== id),
          popup:previous.popup.filter(n => n.id !== id),
          total:Math.max(0,previous.total-1),
        } : {...empty,available:previous.available,solved:previous.solved});
        refreshNotices();
      }
    } catch {
      refreshNotices();
    } finally {
      if (!id) setLoading(false);
    }
  },[]);
  return {...feed,loading,mark,load:()=>reload.current()};
}
