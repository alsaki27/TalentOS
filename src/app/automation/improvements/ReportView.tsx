"use client";
import { useState, type ReactNode } from "react";
import styles from "../page.module.css";
import { readable } from "../shared";
import type { ImprovementReport } from "@/server/services/aiApplyAgents/improvementReport";

const percent = (share: number) => `${Math.round(share * 100)}%`;

function Section<T>({ title, value, empty, none = "Nothing this week.", children }: { title: string; value: T | null; empty: boolean; none?: string; children: (value: T) => ReactNode }) {
  return <section className={styles.section} aria-label={title}>
    <h2>{title}</h2>
    {value === null ? <p>Not available.</p> : empty ? <p>{none}</p> : children(value)}
  </section>;
}

export function ReportView({ report }: { report: ImprovementReport }) {
  const [copied, setCopied] = useState("");
  const copy = (key: string, brief: string) => void navigator.clipboard.writeText(brief)
    .then(() => setCopied(key), () => setCopied("failed:" + key));
  return <>
    <Section title="Stops that block the most tickets" value={report.gaps} empty={!report.gaps?.length}
      none="No open briefs. The Gap Finder writes them once it is set to Suggest.">{gaps =>
      gaps.map(gap => <article key={gap.groupKey}>
        <p>{gap.tickets} tickets, {gap.candidates} candidates: {readable(gap.class)}.</p>
        <pre style={{ whiteSpace: "pre-wrap" }}>{gap.brief}</pre>
        <button type="button" onClick={() => copy(gap.groupKey, gap.brief)}>Copy brief</button>
        {copied === gap.groupKey && <span role="status"> Copied</span>}
        {copied === "failed:" + gap.groupKey && <span role="alert"> Copying failed. Select the text instead.</span>}
      </article>)}</Section>
    <Section title="Agents accepted less often" value={report.fallen} empty={!report.fallen?.length}>{rows =>
      <ul>{rows.map(row => <li key={row.automationId}>{readable(row.automationId.replace(/^ai_apply_/, ""))}: {percent(row.thisWeek)} of {row.decisions} this week, {percent(row.lastWeek)} the week before</li>)}</ul>}</Section>
    <Section title="Question wordings approved" value={report.aliases} empty={report.aliases === 0}>{n =>
      <p>{n} new wording{n === 1 ? "" : "s"} now match a saved answer without a model call.</p>}</Section>
    <Section title="Learned Freefall rules" value={report.learned} empty={!report.learned?.gained.length && !report.learned?.lost.length}>{rules => <>
      {rules.gained.length > 0 && <><h3>Used this week, not last week</h3><ul>{rules.gained.map(r => <li key={r}>{r}</li>)}</ul></>}
      {rules.lost.length > 0 && <><h3>Used last week, not this week</h3><ul>{rules.lost.map(r => <li key={r}>{r}</li>)}</ul></>}
    </>}</Section>
    <Section title="Ready tickets missing something" value={report.blocked} empty={!report.blocked}>{b =>
      <ul><li>No posting link: {b.noLink}</li><li>No tailored résumé: {b.noResume}</li><li>Candidate not in the AI Apply list: {b.notEnrolled}</li></ul>}</Section>
    <Section title="Settings worth a look" value={report.thresholds} empty={!report.thresholds?.length}>{rows =>
      <ul>{rows.map(r => <li key={r}>{r}</li>)}</ul>}</Section>
  </>;
}
