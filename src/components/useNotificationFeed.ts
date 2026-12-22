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

export const AI_ALERT_PAGE_SIZE = 4;
const empty = {
  popupCount: 0, attentionPage: 0, available: false, total: 0, notifications: [] as StaffNotice[],
  popup: [] as StaffNotice[], olderPopup: [] as StaffNotice[], solved: [] as StaffNotice[],
};

// The two responsive bells, popup, and history share a single connection per tab.
export function useNotificationFeed(enabled: boolean, ai: boolean) {
  const [feed, setFeed] = useState(empty);
  const [loading, setLoading] = useState(false);
  const reload = useRef<() => void>(() => {});
  const requestedAttentionPage = useRef(0);

  const browseOlder = useCallback((page: number) => {
    if (requestedAttentionPage.current === page) return;
    requestedAttentionPage.current = page;
    reload.current();
  }, []);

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
        if (ai) params.set("attentionPage", String(requestedAttentionPage.current));
        for (const id of watched) params.append("watch",id);
        const response = await fetch("/api/notifications?"+params.toString(), {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Notification feed unavailable");
        const data = await response.json();
        if (!stopped && !pending) {
          const openAlerts = (rows: StaffNotice[] = []) => ai
            ? rows.filter(n => isAttention(n) && n.type === "warning").slice(0, AI_ALERT_PAGE_SIZE)
            : [];
          const popup = openAlerts(data.popup);
          const olderPopup = openAlerts(data.olderPopup);
          const attentionPage = ai ? Number(data.attentionPage) || 0 : 0;
          requestedAttentionPage.current = attentionPage;
          watched = [...popup, ...olderPopup].map(n => n.id);
          setFeed({notifications:data.notifications ?? [],total:data.total ?? 0,available:true,
            popupCount:ai ? Math.max(popup.length,Number(data.popupCount) || 0) : 0,
            solved: ai ? (data.solved ?? []).filter(isSolved).slice(0, 2 * AI_ALERT_PAGE_SIZE) : [],
            popup, olderPopup, attentionPage});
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
        const readAt = new Date().toISOString();
        const isMarked = (n: StaffNotice) => !id || n.id === id;
        const applyRead = (n: StaffNotice) => isMarked(n) && !n.read_at ? {...n, read_at:readAt} : n;
        setFeed(previous => {
          const wasUnread = [...previous.notifications, ...previous.popup, ...previous.olderPopup]
            .some(n => isMarked(n) && !n.read_at);
          return {
            ...previous,
            notifications: previous.notifications.filter(n => !isMarked(n)),
            popup: previous.popup.map(applyRead),
            olderPopup: previous.olderPopup.map(applyRead),
            total: id ? Math.max(0, previous.total - Number(wasUnread)) : 0,
          };
        });
        refreshNotices();
      }
    } catch {
      refreshNotices();
    } finally {
      if (!id) setLoading(false);
    }
  },[]);
  return {...feed,loading,mark,browseOlder,load:()=>reload.current()};
}
