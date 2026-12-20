"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BellRing, MailOpen, ChevronDown, ChevronUp } from "lucide-react";
import { NoticeAction } from "./NoticeAction";
import { SolvedBadge, solvedSubject } from "./SolvedBadge";
import type { useNotificationFeed } from "./useNotificationFeed";
import styles from "./AiApplyAlerts.module.css";

export default function AiApplyAlerts({feed}:{feed:ReturnType<typeof useNotificationFeed>}) {
  const [folded,setFolded] = useState(false);
  // A read, dismissal, or membership change alone must never trigger a success message.
  const prior = useRef(new Set<string>());
  const [completed,setCompleted] = useState<string[]>([]);
  useEffect(() => {
    const newlySolved = feed.solved.filter(n => prior.current.has(n.id)).map(n=>n.id);
    prior.current = new Set(feed.popup.map(n=>n.id));
    if (newlySolved.length) setCompleted(newlySolved);
  },[feed.popup,feed.solved]);
  useEffect(() => {
    if (!completed.length) return;
    const timer = setTimeout(()=>setCompleted([]),6000);
    return () => clearTimeout(timer);
  },[completed]);
  const confirmed = feed.solved.filter(n=>completed.includes(n.id));
  if (!feed.popup.length && !confirmed.length) return null;
  return (
    <aside className={styles.box} aria-label="AI Apply attention">
      {confirmed.length>0 && <div className={styles.confirmation} role="status" aria-label="Resolved AI Apply alerts">
        <SolvedBadge />
        <div>{confirmed.map(n=><p key={n.id}>{solvedSubject(n.title)}</p>)}</div>
      </div>}
      {feed.popup.length>0 && <header className={styles.header}>
        <BellRing size={17} aria-hidden="true" />
        <strong>AI Apply</strong>
        <span className={styles.status} role="status">Needs attention</span>
        <button type="button" className={styles.icon} aria-label={folded ? "Expand alerts" : "Collapse alerts"}
          aria-expanded={!folded} onClick={()=>setFolded(!folded)}>
          {folded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>
      </header>}
      {feed.popup.length>0 && !folded && <>
        <div className={styles.list} aria-live="polite" aria-relevant="additions text">
          {feed.popup.map(n => (
            <article key={n.id} className={styles.card}>
              <div className={styles.row}>
                <strong>{n.title}</strong>
                <button type="button" className={styles.icon} aria-label={`Mark ${n.title} as read`}
                  title="Mark as read for me" onClick={()=>void feed.mark(n.id)}><MailOpen size={16} aria-hidden="true" /></button>
              </div>
              {n.body && <p title={n.body}>{n.body}</p>}
              <div className={styles.row}>
                <NoticeAction notice={n} className={styles.action} onClick={()=>{setFolded(true); void feed.mark(n.id);}}>
                  {n.claimTicket ? "Claim & answer" : n.link?.includes("aiApplyTicket=") ? "Open question" : "Open job"}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </NoticeAction>
                <time dateTime={n.created_at}>{new Date(n.created_at).toLocaleString(undefined,{
                  month:"short",day:"numeric",hour:"numeric",minute:"2-digit",
                })}</time>
              </div>
            </article>
          ))}
        </div>
        <Link className={styles.footer} href="/notifications" onClick={()=>setFolded(true)}>View all notifications</Link>
      </>}
    </aside>
  );
}
