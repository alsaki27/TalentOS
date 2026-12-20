"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BellRing, Check, ChevronDown, ChevronUp } from "lucide-react";
import { NoticeAction } from "./NoticeAction";
import type { useNotificationFeed } from "./useNotificationFeed";
import styles from "./AiApplyAlerts.module.css";

export default function AiApplyAlerts({feed}:{feed:ReturnType<typeof useNotificationFeed>}) {
  const [folded,setFolded] = useState(false);
  if (!feed.popup.length) return null;
  return (
    <aside className={styles.box} aria-label="AI Apply attention">
      <header className={styles.header}>
        <BellRing size={17} aria-hidden="true" />
        <strong>AI Apply</strong>
        <span className={styles.status} role="status">Needs attention</span>
        <button type="button" className={styles.icon} aria-label={folded ? "Expand alerts" : "Collapse alerts"}
          aria-expanded={!folded} onClick={()=>setFolded(!folded)}>
          {folded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>
      </header>
      {!folded && <>
        <div className={styles.list} aria-live="polite" aria-relevant="additions text">
          {feed.popup.map(n => (
            <article key={n.id} className={styles.card}>
              <div className={styles.row}>
                <strong>{n.title}</strong>
                <button type="button" className={styles.icon} aria-label={`Mark ${n.title} as read`}
                  title="Mark as read for me" onClick={()=>void feed.mark(n.id)}><Check size={16} /></button>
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
