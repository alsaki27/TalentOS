"use client";

import { useCallback, useEffect, useState } from "react";

type Category = "" | "signup" | "verification" | "password_reset";
interface AccountMailEvent {
  id: string;
  candidate_id: string | null;
  candidate_name: string | null;
  sender_email: string | null;
  category: Exclude<Category, "">;
  sent_at: string;
}
const label: Record<Exclude<Category, "">, string> = {
  signup: "Signup", verification: "Verification", password_reset: "Password reset",
};

function gmailSearchUrl(mailbox: string, event: AccountMailEvent) {
  const day = new Date(event.sent_at);
  const after = new Date(day.getTime() - 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
  const before = new Date(day.getTime() + 2 * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
  const search = `${event.sender_email ? `from:${event.sender_email} ` : ""}after:${after} before:${before}`;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#search/${encodeURIComponent(search)}`;
}

export function AccountMailPanel({ candidates }: { candidates: { id: string; name: string }[] }) {
  const [candidateId, setCandidateId] = useState("");
  const [category, setCategory] = useState<Category>("");
  const [page, setPage] = useState(1);
  const [events, setEvents] = useState<AccountMailEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [mailbox, setMailbox] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page) });
    if (candidateId) params.set("candidateId", candidateId);
    if (category) params.set("category", category);
    try {
      const response = await fetch(`/api/inbox/account-mail?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load account mail.");
      setEvents(data.events || []);
      setTotal(data.total || 0);
      setMailbox(data.mailbox || "");
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load account mail.");
    } finally { setLoading(false); }
  }, [candidateId, category, page]);

  useEffect(() => {
    setLoading(true);
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  return <section aria-label="Account mail" style={{ display: "grid", gap: 12 }}>
    <p className="muted" style={{ margin: 0 }}>Signup, verification, and reset mail received by the shared mailbox. Message contents and codes stay in Gmail. This list updates automatically.</p>
    <div className="inbox-filter-box" style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: 10 }}>
      <select className="input" aria-label="Filter account mail by candidate" value={candidateId}
        onChange={event => { setCandidateId(event.target.value); setPage(1); }}>
        <option value="">All candidates, including unmatched</option>
        {[...candidates].sort((a,b) => a.name.localeCompare(b.name)).map(person =>
          <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
      <select className="input" aria-label="Filter account mail by type" value={category}
        onChange={event => { setCategory(event.target.value as Category); setPage(1); }}>
        <option value="">All account mail</option>
        {Object.entries(label).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>
      <button className="btn outline" onClick={() => void load()}>Refresh</button>
    </div>
    {error && <div className="alert error" role="alert">{error}</div>}
    {loading ? <p>Loading account mail…</p> : events.length === 0 ? <p>No matching account mail yet.</p> :
      <div style={{ display: "grid", gap: 10 }}>
        {events.map(event => <article className="card" key={event.id} style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <strong>{label[event.category]}</strong><time>{new Date(event.sent_at).toLocaleString()}</time>
          </div>
          <div style={{ marginTop: 6 }}>{event.candidate_name || "Candidate not matched"} · {event.sender_email || "Sender unknown"}</div>
          {mailbox && <a href={gmailSearchUrl(mailbox, event)} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 8 }}>Find message in shared Gmail</a>}
        </article>)}
      </div>}
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <button className="btn outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>{total} messages · page {page}</span>
      <button className="btn outline" disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  </section>;
}
