"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import InterviewCard from "@/components/InterviewCard";
import Pagination from "@/components/Pagination";
import { formatZonedDate, formatZonedTime, zonedDateKey } from "@/lib/easternTime";
import { INTERVIEW_ROUND_TYPES } from "@/lib/applicationInterviewPreparation";

interface InterviewItem {
  id: string;
  schedule_id: string | null;
  application_id: string;
  round_name: string;
  round_type?: "screening" | "interview";
  round_number: number;
  type_round_number?: number;
  scheduled_at: string | null;
  time_zone: string;
  duration_minutes: number;
  status: string;
  location: string | null;
  meeting_link: string | null;
  has_transcript: boolean;
  applications: {
    candidate_id: string;
    job_id: string;
    candidates: { id: string; name: string; email: string | null } | null;
    jobs: { id: string; title: string; company: string | null } | null;
  } | null;
  panel: {
    id: string;
    interviewer_id: string;
    role: string;
    status: string;
    feedback_submitted: boolean;
    profile: { display_name: string | null; email: string | null } | null;
  }[];
}

function statusBadgeClass(status: string) {
  switch (status) {
    case "scheduled": return "badge-scheduled";
    case "completed": return "badge-offer";
    case "cancelled": return "badge-closed";
    case "no_show": return "badge-rejected";
    case "in_progress": return "badge-in_progress";
    case "unscheduled": return "badge";
    default: return "badge";
  }
}

function initials(name: string | null | undefined) {
  if (!name) return "?";
  return name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
}

function formatTime(dateStr: string | null, timeZone: string) {
  return formatZonedTime(dateStr, timeZone);
}

function formatDate(dateStr: string | null, timeZone: string) {
  return formatZonedDate(dateStr, timeZone);
}

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function startOfWeek(d: Date) {
  const x = new Date(d);
  const day = x.getDay();
  x.setDate(x.getDate() - day);
  x.setHours(0, 0, 0, 0);
  return x;
}

export default function InterviewsPage() {
  const [tab, setTab] = useState<"calendar" | "list">("calendar");
  const [items, setItems] = useState<InterviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [transcriptFilter, setTranscriptFilter] = useState<"" | "yes" | "no">("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [actionId, setActionId] = useState("");
  const [notesFor, setNotesFor] = useState<InterviewItem | null>(null);

  function buildParams(pageNum: number, size: number) {
    const params = new URLSearchParams();
    params.set("page", String(pageNum));
    params.set("pageSize", String(size));
    if (search) params.set("search", search);
    if (statusFilter) params.set("status", statusFilter);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    if (transcriptFilter) params.set("hasTranscript", transcriptFilter);
    return params;
  }

  async function load(pageNum: number, size: number = pageSize) {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/interviews?${buildParams(pageNum, size)}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load interviews.");
      const data = await res.json();
      const newTotal = data.total ?? 0;
      const totalPages = Math.max(1, Math.ceil(newTotal / size));
      if (pageNum > totalPages && pageNum > 1) {
        setLoading(false);
        return load(totalPages, size);
      }
      setItems(data.items ?? []);
      setTotal(newTotal);
      setPage(pageNum);
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Could not load interviews." });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(1, pageSize); }, [search, statusFilter, dateFrom, dateTo, transcriptFilter, pageSize]);

  async function cancelInterview(id: string) {
    if (!confirm("Cancel this interview?")) return;
    setActionId(`${id}:cancel`);
    setFeedback(null);
    const res = await fetch(`/api/interviews/${id}`, {
      method: "PATCH",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    });
    setActionId("");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFeedback({ kind: "error", text: data.error || "Could not cancel interview." });
      return;
    }
    setFeedback({ kind: "success", text: "Interview cancelled." });
    load(page, pageSize);
  }

  async function sendReminder(id: string) {
    setActionId(`${id}:reminder`);
    setFeedback(null);
    // Placeholder — actual reminder logic depends on email integration
    await new Promise((r) => setTimeout(r, 500));
    setActionId("");
    setFeedback({ kind: "success", text: "Reminder sent (placeholder)." });
  }

  // Calendar: upcoming 7 days from today
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const weekStart = startOfWeek(today);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  const interviewsByDay = new Map<number, InterviewItem[]>();
  const weekDayIndexes = new Map(weekDays.map((day, index) => [localDateKey(day), index]));
  for (const item of items) {
    if (!item.scheduled_at) continue;
    const dayIndex = weekDayIndexes.get(zonedDateKey(item.scheduled_at, item.time_zone) || "");
    if (dayIndex === undefined) continue;
    const list = interviewsByDay.get(dayIndex) ?? [];
    list.push(item);
    interviewsByDay.set(dayIndex, list);
  }

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const unscheduledCount = items.filter((i) => !i.scheduled_at).length;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Interviews</h1>
          <div className="page-kicker">Schedule, manage, and review candidate interviews.</div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <Link href="/interviews/scorecards">
            <button>Scorecards</button>
          </Link>
          <Link href="/interviews/schedule">
            <button className="btn-primary">Schedule Interview</button>
          </Link>
        </div>
      </div>

      {feedback && <div className={`toast ${feedback.kind === "error" ? "toast-error" : ""}`}>{feedback.text}</div>}

      <div className="workflow-panel">
        <div className="filter-bar">
          <input placeholder="Search candidate, round..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="unscheduled">Not scheduled</option>
            <option value="scheduled">Scheduled</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
            <option value="no_show">No Show</option>
          </select>
          <select value={transcriptFilter} onChange={(e) => setTranscriptFilter(e.target.value as "" | "yes" | "no")}>
            <option value="">All transcripts</option>
            <option value="yes">Has transcript</option>
            <option value="no">No transcript</option>
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} placeholder="From" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} placeholder="To" />
          <span className="muted" style={{ fontSize: 12 }}>{items.length} of {total}</span>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button className={tab === "calendar" ? "btn-primary" : ""} onClick={() => setTab("calendar")}>Calendar</button>
        <button className={tab === "list" ? "btn-primary" : ""} onClick={() => setTab("list")}>List</button>
      </div>

      {loading ? (
        <div className="loading-panel">Loading interviews...</div>
      ) : tab === "calendar" ? (
        <div>
          {unscheduledCount > 0 && (
            <div className="empty" style={{ marginBottom: 12, textAlign: "left", padding: "10px 14px" }}>
              {unscheduledCount} interview-stage application{unscheduledCount === 1 ? "" : "s"} match{unscheduledCount === 1 ? "es" : ""} your filters but {unscheduledCount === 1 ? "hasn't" : "haven't"} been scheduled yet, so {unscheduledCount === 1 ? "it doesn't" : "they don't"} show on the calendar.{" "}
              <button className="btn-compact" onClick={() => setTab("list")}>View in list</button>
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 8, marginBottom: 12 }}>
            {weekDays.map((day, i) => (
              <div key={i} className="card" style={{ padding: 10, textAlign: "center", minHeight: 60 }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>{dayNames[day.getDay()]}</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: isSameDay(day, today) ? "var(--accent)" : "var(--ink)" }}>
                  {day.getDate()}
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 8 }}>
            {weekDays.map((day, i) => {
              const dayInterviews = interviewsByDay.get(i) ?? [];
              return (
                <div key={i} style={{ minHeight: 120 }}>
                  {dayInterviews.length === 0 && (
                    <div className="muted" style={{ fontSize: 11, textAlign: "center", paddingTop: 20 }}>No interviews</div>
                  )}
                  {dayInterviews.map((item) => (
                    <div key={item.id} style={{ marginBottom: 8 }}>
                      <InterviewCard interview={item} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div>
          {total === 0 ? (
            <div className="empty">No interviews found.</div>
          ) : (
            <div className="table-shell">
              <table className="table table-compact">
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th>Job</th>
                    <th>Round</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Status</th>
                    <th>Transcript</th>
                    <th>Panel</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="cell-main">
                        <Link className="row-link" href={`/interviews/${item.id}`}>
                          {item.applications?.candidates?.name ?? "—"}
                        </Link>
                        <div className="muted" style={{ fontSize: 12 }}>{item.applications?.candidates?.email}</div>
                      </td>
                      <td className="cell-main">
                        <Link className="row-link" href={`/jobs/${item.applications?.jobs?.id}`}>
                          {item.applications?.jobs?.title ?? "—"}
                        </Link>
                        <div className="muted" style={{ fontSize: 12 }}>{item.applications?.jobs?.company}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.round_name}</div>
                        {item.schedule_id && <div className="muted" style={{ fontSize: 11 }}>{INTERVIEW_ROUND_TYPES[item.round_type ?? "interview"]} {item.type_round_number ?? item.round_number}</div>}
                      </td>
                      <td>{formatDate(item.scheduled_at, item.time_zone)}</td>
                      <td>{formatTime(item.scheduled_at, item.time_zone)}</td>
                      <td><span className={`badge ${statusBadgeClass(item.status)}`}>{item.status.replaceAll("_", " ")}</span></td>
                      <td>
                        {item.has_transcript ? (
                          <button className="btn-compact" onClick={() => setNotesFor(item)}>✅ View</button>
                        ) : (
                          <span className="muted">— None</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4 }}>
                          {item.panel.slice(0, 3).map((p) => (
                            <span key={p.id} className="avatar-circle" title={p.profile?.display_name || p.profile?.email || p.interviewer_id}>
                              {initials(p.profile?.display_name || p.profile?.email)}
                            </span>
                          ))}
                          {item.panel.length > 3 && (
                            <span className="avatar-circle" style={{ background: "var(--bg)", color: "var(--ink-soft)" }}>+{item.panel.length - 3}</span>
                          )}
                          {item.panel.length === 0 && <span className="muted">—</span>}
                        </div>
                      </td>
                      <td>
                        <div className="action-group">
                          {item.schedule_id ? (
                            <>
                              <Link href={`/interviews/${item.schedule_id}`}><button className="btn-compact">View</button></Link>
                              <button className="btn-compact" disabled={actionId === `${item.schedule_id}:cancel`} onClick={() => cancelInterview(item.schedule_id!)}>
                                {actionId === `${item.schedule_id}:cancel` ? "Cancelling..." : "Cancel"}
                              </button>
                              <button className="btn-compact" disabled={actionId === `${item.schedule_id}:reminder`} onClick={() => sendReminder(item.schedule_id!)}>
                                {actionId === `${item.schedule_id}:reminder` ? "Sending..." : "Reminder"}
                              </button>
                            </>
                          ) : (
                            <>
                              <Link href={`/candidates/${item.applications?.candidate_id}`}><button className="btn-compact">View candidate</button></Link>
                              <Link href={`/interviews/schedule?applicationId=${item.application_id}`}><button className="btn-compact btn-primary">Schedule</button></Link>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {total > 0 && (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={(newPage) => load(newPage, pageSize)}
              onPageSizeChange={(newSize) => setPageSize(newSize)}
            />
          )}
        </div>
      )}

      {notesFor && <TranscriptModal item={notesFor} onClose={() => setNotesFor(null)} />}
    </>
  );
}

interface Comment {
  id: string;
  body: string;
  commenter_name: string;
  created_at: string;
}

function TranscriptModal({ item, onClose }: { item: InterviewItem; onClose: () => void }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/applications/${item.application_id}/comments`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => setComments(Array.isArray(data) ? data : []))
      .finally(() => setLoading(false));
  }, [item.application_id]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <h2>
          Interview transcript — {item.applications?.candidates?.name ?? "—"}
          <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
            {item.applications?.jobs?.title} {item.applications?.jobs?.company ? `• ${item.applications.jobs.company}` : ""}
          </div>
        </h2>
        {loading ? (
          <div className="loading-panel">Loading...</div>
        ) : comments.length === 0 ? (
          <p className="muted">No transcript comment found for this application (notes column may hold it instead).</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, maxHeight: "60vh", overflow: "auto" }}>
            {comments.map((c) => (
              <div key={c.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                  {c.commenter_name} • {new Date(c.created_at).toLocaleString()}
                </div>
                <p style={{ whiteSpace: "pre-wrap", margin: 0, lineHeight: 1.5, fontSize: 13 }}>{c.body}</p>
              </div>
            ))}
          </div>
        )}
        <div className="modal-actions">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
