"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BellRing, MailOpen, X } from "lucide-react";
import { NoticeAction } from "./NoticeAction";
import { SolvedBadge, solvedSubject } from "./SolvedBadge";
import { AI_ALERT_PAGE_SIZE, type StaffNotice, type useNotificationFeed } from "./useNotificationFeed";
import styles from "./AiApplyAlerts.module.css";

function JobAlertIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round">
        <path d="M10.5 8V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v2" />
        <rect x="2.5" y="8" width="27" height="20" rx="4" />
      </g>
      <path fill="currentColor" d="M16 10.5a1 1 0 0 1 1 1v.45a4.6 4.6 0 0 1 3.5 4.55v1.3c0 1.7 1 2.35 1.5 3.2a.8.8 0 0 1-.7 1.2H10.7A.8.8 0 0 1 10 21c.5-.85 1.5-1.5 1.5-3.2v-1.3a4.6 4.6 0 0 1 3.5-4.55v-.45a1 1 0 0 1 1-1Zm-1.9 13h3.8a1.9 1.9 0 0 1-3.8 0Z" />
    </svg>
  );
}

export default function AiApplyAlerts({feed}:{feed:ReturnType<typeof useNotificationFeed>}) {
  const [open,setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) close.current?.focus({preventScroll:true});
    else if (wasOpen.current) toggle.current?.focus({preventScroll:true});
    wasOpen.current = open;
  },[open]);
  // A read, dismissal, or membership change alone must never trigger a success message.
  const prior = useRef(new Set<string>());
  const [completed,setCompleted] = useState<string[]>([]);
  useEffect(() => {
    const newlySolved = feed.solved.filter(n => prior.current.has(n.id)).map(n=>n.id);
    prior.current = new Set([...feed.popup, ...feed.olderPopup].map(n => n.id));
    if (newlySolved.length) setCompleted(newlySolved);
  },[feed.popup,feed.olderPopup,feed.solved]);
  useEffect(() => {
    if (!completed.length) return;
    const timer = setTimeout(()=>setCompleted([]),6000);
    return () => clearTimeout(timer);
  },[completed]);
  const confirmed = feed.solved.filter(n=>completed.includes(n.id));
  const count = feed.popupCount;
  const olderCount = Math.max(0, count - AI_ALERT_PAGE_SIZE);
  const olderPages = Math.ceil(olderCount / AI_ALERT_PAGE_SIZE);
  const olderPage = feed.attentionPage;
  const label = !feed.available ? "Checking for AI Apply alerts" :
    count ? count+" open AI Apply "+(count===1?"alert":"alerts") : "No open AI Apply alerts";

  function closePanel() {
    setOpen(false);
    feed.browseOlder(0);
  }

  function renderAlert(n: StaffNotice) {
    return (
      <article key={n.id} className={styles.card}>
        <div className={styles.row}>
          <strong>{n.title}</strong>
          {!n.read_at && (
            <button type="button" className={styles.icon} aria-label={`Mark ${n.title} as read`}
              title="Mark as read for me" onClick={()=>{close.current?.focus({preventScroll:true}); void feed.mark(n.id);}}>
              <MailOpen size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {n.body && <p title={n.body}>{n.body}</p>}
        <div className={styles.row}>
          <NoticeAction notice={n} className={styles.action} onClick={()=>{
            closePanel();
            if (!n.read_at) void feed.mark(n.id);
          }}>
            {n.claimTicket ? "Claim & answer" : n.link?.includes("aiApplyTicket=") ? "Open question" : "Open job"}
            <ArrowUpRight size={14} aria-hidden="true" />
          </NoticeAction>
          <time dateTime={n.created_at}>{new Date(n.created_at).toLocaleString(undefined,{
            month:"short",day:"numeric",hour:"numeric",minute:"2-digit",
          })}</time>
        </div>
      </article>
    );
  }

  if (!open) return (
    <aside className={styles.dock} aria-label="AI Apply attention">
      <button ref={toggle} type="button" className={styles.circle} aria-expanded={false}
        aria-label={"Open AI Apply notifications. "+label} title={"AI Apply · "+label}
        onClick={()=>setOpen(true)}>
        {confirmed.length>0 ? (
          <span className={styles.done} role="status" aria-label="Resolved AI Apply alerts"><SolvedBadge /></span>
        ) : <JobAlertIcon />}
        {count>0 && <span aria-hidden="true" className={styles.count}
          key={feed.popup[0]?.id}>{count>99?"99+":count}</span>}
        {!feed.available && <span className={styles.connecting} aria-hidden="true" />}
      </button>
      <span className="sr-only" role="status" aria-atomic="true">{label}</span>
    </aside>
  );

  return (
    <aside className={styles.box} aria-label="AI Apply attention"
      onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();closePanel();}}}>
      <header className={styles.header}>
        <BellRing size={17} aria-hidden="true" />
        <strong>AI Apply</strong>
        {count>0 && <span className={styles.status} role="status">Needs attention · {count}</span>}
        <button type="button" ref={close} className={styles.icon} aria-label="Close AI Apply notifications"
          onClick={closePanel}><X size={18} aria-hidden="true" /></button>
      </header>
      {confirmed.length>0 && <div className={styles.confirmation} role="status" aria-label="Resolved AI Apply alerts">
        <SolvedBadge />
        <div>{confirmed.map(n=><p key={n.id}>{solvedSubject(n.title)}</p>)}</div>
      </div>}
      {feed.popup.length>0 ? (
        <div className={styles.list} aria-live="polite" aria-relevant="additions text">
          {feed.popup.map(renderAlert)}
          {olderCount>0 && (
            <div className={styles.olderControls}>
              <button type="button" className={styles.action} aria-expanded={olderPage>0} aria-controls="ai-apply-older-alerts"
                onClick={()=>feed.browseOlder(olderPage ? 0 : 1)}>
                {olderPage ? "Hide older alerts" : `Show older alerts (${olderCount})`}
              </button>
              {olderPage>0 && olderPages>1 && (
                <div className={styles.olderPages} role="group" aria-label="Older alerts pages">
                  <button type="button" className={styles.action} disabled={olderPage===1}
                    onClick={()=>feed.browseOlder(olderPage-1)}>Previous</button>
                  <span>Page {olderPage} of {olderPages}</span>
                  <button type="button" className={styles.action} disabled={olderPage>=olderPages}
                    onClick={()=>feed.browseOlder(olderPage+1)}>Next</button>
                </div>
              )}
            </div>
          )}
          <div id="ai-apply-older-alerts" hidden={olderPage===0}>
            {feed.olderPopup.map(renderAlert)}
          </div>
        </div>
      ) : !confirmed.length && (
        <div className={styles.empty}>
          <p role="status">{label}</p>
          {!feed.available && <button type="button" className={styles.action} onClick={()=>void feed.load()}>Refresh</button>}
        </div>
      )}
      <Link className={styles.footer} href="/notifications" onClick={closePanel}>View all notifications</Link>
    </aside>
  );
}
