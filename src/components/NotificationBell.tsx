"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SolvedBadge, solvedSubject } from "./SolvedBadge";
import { NoticeAction } from "./NoticeAction";
import type { useNotificationFeed } from "./useNotificationFeed";
import { Bell, Check, Info, AlertTriangle, AlertCircle, AtSign, X } from "lucide-react";

const typeIcons: Record<string, React.ReactNode> = {
  info: <Info className="w-4 h-4 text-ink-soft" />,
  success: <Check className="w-4 h-4 text-accent" />,
  warning: <AlertTriangle className="w-4 h-4 text-warn" />,
  error: <AlertCircle className="w-4 h-4 text-danger" />,
  mention: <AtSign className="w-4 h-4 text-accent" />,
  email_reply_waiting: <AlertTriangle className="w-4 h-4 text-warn" />,
  email_reply_overdue: <AlertCircle className="w-4 h-4 text-danger" />,
};

export default function NotificationBell({feed}:{feed:ReturnType<typeof useNotificationFeed>}) {
  const [open,setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const {notifications,total:unreadCount,loading,load:loadNotifications} = feed;

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", onClickOutside);
      return () => document.removeEventListener("mousedown", onClickOutside);
    }
  }, [open]);

  return (
    <div className="relative" ref={panelRef}>
      <button
        className="notif-trigger relative flex items-center justify-center w-11 h-11 p-0 rounded-md border border-transparent hover:border-border hover:bg-bg transition-colors"
        onClick={() => { if (!open) void loadNotifications(); setOpen(!open); }}
        aria-label="Notifications"
        aria-expanded={open}
      >
        <Bell className="w-[22px] h-[22px] text-ink-soft" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="notif-panel">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <span className="text-sm font-semibold text-ink">Notifications</span>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  className="text-xs font-medium text-accent hover:underline"
                  onClick={()=>void feed.mark()}
                  disabled={loading}
                >
                  Mark all read
                </button>
              )}
            </div>
          </div>

          <div className="max-h-[360px] overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-ink-soft">
                No unread notifications
              </div>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="flex items-start border-b border-border last:border-b-0 hover:bg-bg">
                  <NoticeAction notice={n} className="flex-1 min-w-0 flex items-start text-left gap-3 pl-4 pr-2 py-3"
                    onClick={() => { setOpen(false); void feed.mark(n.id); }}>
                    <div className="mt-0.5 shrink-0">{typeIcons[n.type] || typeIcons.info}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{n.title}</p>
                      {n.claimTicket && <span className="text-xs text-accent">Claim &amp; answer</span>}
                      {n.body && <p className="text-xs text-ink-soft mt-0.5 line-clamp-2">{n.body}</p>}
                      <p className="text-[11px] text-ink-soft mt-1">
                        {new Date(n.created_at).toLocaleString()}
                      </p>
                    </div>
                  </NoticeAction>
                  <button
                    className="mt-3 mr-3 p-1 rounded hover:bg-border text-ink-soft"
                    onClick={() => void feed.mark(n.id)}
                    aria-label={`Dismiss ${n.title}`}
                    title="Dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {feed.solved.length>0 && <section aria-label="Solved AI Apply alerts" className="border-t border-border px-4 py-2">
            {feed.solved.slice(0,2).map(n=><div key={n.id} className="flex gap-2 items-center py-1 text-xs">
              <SolvedBadge />
              <span className="truncate" title={n.title}>{solvedSubject(n.title)}</span>
            </div>)}
          </section>}
          <div className="px-4 py-2 border-t border-border text-center">
            <Link
              href="/notifications"
              className="text-xs font-medium text-accent hover:underline"
              onClick={() => setOpen(false)}
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
