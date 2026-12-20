"use client";

import { useEffect, useRef, useState } from "react";
import { SolvedBadge, solvedSubject } from "@/components/SolvedBadge";
import { NoticeAction } from "@/components/NoticeAction";
import { FEED_CHANGE, isAttention, isSolved, refreshNotices, type StaffNotice } from "@/components/useNotificationFeed";
import {
  Bell,
  MailOpen,
  Check,
  Info,
  AlertTriangle,
  AlertCircle,
  AtSign,
  X,
  Filter,
  ChevronLeft,
  ChevronRight,
  Trash2,
} from "lucide-react";

const typeIcons: Record<string, React.ReactNode> = {
  info: <Info className="w-4 h-4 text-ink-soft" />,
  success: <Check className="w-4 h-4 text-accent" />,
  warning: <AlertTriangle className="w-4 h-4 text-warn" />,
  error: <AlertCircle className="w-4 h-4 text-danger" />,
  mention: <AtSign className="w-4 h-4 text-accent" />,
};

const typeBadge: Record<string, string> = {
  info: "badge",
  success: "badge badge-interview",
  warning: "badge badge-in_progress",
  error: "badge badge-rejected",
  mention: "badge badge-offer",
};

const PAGE_SIZE = 20;

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<StaffNotice[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "unread" | "mention" | "system">("all");

  const requestId = useRef(0);
  const dismissed = useRef(new Map<string,string>());
  async function load(pageNum: number, silent = false) {
    const request = ++requestId.current;
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(pageNum),
        pageSize: String(PAGE_SIZE),
      });
      if (filter === "unread") params.set("unread", "1");
      if (filter === "mention") params.set("type", "mention");
      if (filter === "system") params.set("type", "info");
      const res = await fetch(`/api/notifications?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load");
      const data = await res.json();
      if (request !== requestId.current) return;
      const rows: StaffNotice[] = data.notifications ?? [];
      setNotifications(rows.filter(n => !n.read_at || dismissed.current.get(n.id) !== n.type));
      setTotal(data.total ?? 0);
      setPage(pageNum);
    } catch {
      if (request !== requestId.current) return;
      setNotifications([]);
      setTotal(0);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    load(1);
  }, [filter]);

  useEffect(() => {
    const update = () => { if (!document.hidden) void load(page,true); };
    window.addEventListener(FEED_CHANGE,update);
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    return () => {
      window.removeEventListener(FEED_CHANGE,update);
      window.removeEventListener("focus",update);
      document.removeEventListener("visibilitychange",update);
    };
  },[filter,page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  async function markRead(id: string) {
    try {
      const res = await fetch(`/api/notifications/${id}/read`, {
        method: "POST",
        cache: "no-store",
        keepalive: true,
      });
      if (res.ok) {
        refreshNotices();
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
        );
      }
    } catch {
      // ignore
    }
  }

  async function markAllRead() {
    try {
      const res = await fetch("/api/notifications/mark-all-read", {
        method: "POST",
        cache: "no-store",
      });
      if (res.ok) {
        refreshNotices();
        setNotifications((prev) => prev.map((n) => ({ ...n, read_at: new Date().toISOString() })));
      }
    } catch {
      // ignore
    }
  }

  async function dismiss(id: string) {
    try {
      const res = await fetch(`/api/notifications/${id}/read`, {
        method: "POST",
        cache: "no-store",
      });
      if (res.ok) {
        refreshNotices();
        const item = notifications.find(n => n.id === id);
        if (item) dismissed.current.set(id,item.type);
        setNotifications((prev) => prev.filter((n) => n.id !== id));
        setTotal((t) => Math.max(0, t - 1));
      }
    } catch {
      // ignore
    }
  }

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <h1>Notifications</h1>
          <p className="page-kicker">All your notifications in one place</p>
        </div>
        <div className="action-group">
          <button className="btn flex items-center gap-2" onClick={markAllRead}>
            <MailOpen size={16} aria-hidden="true" />
            Mark all as read
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-ink-soft" />
          {(["all", "unread", "mention", "system"] as const).map((f) => (
            <button
              key={f}
              className={`btn btn-compact ${filter === f ? "btn-primary" : ""}`}
              onClick={() => setFilter(f)}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
        <span className="muted text-xs">{total} total</span>
      </div>

      {loading ? (
        <div className="loading-panel">Loading notifications...</div>
      ) : notifications.length === 0 ? (
        <div className="empty">
          <Bell className="w-8 h-8 text-ink-soft mx-auto mb-3" />
          <p>No notifications</p>
          <p className="text-xs mt-1">You&apos;re all caught up</p>
        </div>
      ) : (
        <div className="card space-y-0">
          {notifications.map((n, i) => (
            <div
              key={n.id}
              className={`flex items-start gap-3 py-3 px-4 ${
                i !== notifications.length - 1 ? "border-b border-border" : ""
              } ${!n.read_at ? "bg-accent-soft/20" : ""}`}
            >
              {!isSolved(n) && <div className="mt-0.5 shrink-0">{typeIcons[n.type] || typeIcons.info}</div>}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  {isSolved(n) ? <SolvedBadge /> : <span className={typeBadge[n.type] || typeBadge.info}>{isAttention(n) ? "Needs attention" : n.type}</span>}
                  {!n.read_at && <span className="badge badge-priority-urgent">New</span>}
                </div>
                <p className="text-sm font-medium text-ink mt-1">
                  {!isSolved(n) && (n.entity_id || n.link) ? (
                    <NoticeAction notice={n} className="row-link" onClick={() => { if (!n.read_at) void markRead(n.id); }}>
                      {n.claimTicket ? "Claim & answer · " : ""}{n.title}
                    </NoticeAction>
                  ) : (
                    isSolved(n) ? solvedSubject(n.title) : n.title
                  )}
                </p>
                {n.body && <p className="text-sm text-ink-soft mt-1">{isSolved(n) ? n.body.split(" — ")[0] + " · No further action needed for this alert." : n.body}</p>}
                <p className="text-[11px] text-ink-soft mt-1">
                  {new Date(n.created_at).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {!n.read_at && (
                  <button
                    className="btn btn-compact"
                    onClick={() => markRead(n.id)}
                    title="Mark as read"
                  >
                    <MailOpen size={16} aria-hidden="true" />
                  </button>
                )}
                <button
                  className="btn btn-compact btn-danger"
                  onClick={() => dismiss(n.id)}
                  title="Dismiss"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="pagination-bar">
          <button
            className="btn btn-compact"
            onClick={() => load(page - 1)}
            disabled={loading || page <= 1}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs text-ink-soft">
            Page {page} of {totalPages}
          </span>
          <button
            className="btn btn-compact"
            onClick={() => load(page + 1)}
            disabled={loading || page >= totalPages}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
