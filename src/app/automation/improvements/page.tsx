"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import styles from "../page.module.css";
import { ReportView } from "./ReportView";
import type { ImprovementReport } from "@/server/services/aiApplyAgents/improvementReport";

export default function ImprovementsPage() {
  const [report, setReport] = useState<ImprovementReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/admin/ai-apply-agents/improvements", { cache: "no-store" })
      .then(async response => { if (!response.ok) throw new Error(); setReport(await response.json() as ImprovementReport); })
      .catch(() => setError("The report could not be loaded. Managers and admins can open it."));
  }, []);
  return <main style={{ padding: 24, maxWidth: 900 }}>
    <p><Link href="/automation">Back to Automation</Link></p>
    <h1>What to improve next</h1>
    <p className={styles.help}>The last seven days, worked out from recorded results. No model writes any of it.</p>
    {error ? <p role="alert">{error}</p> : report ? <ReportView report={report} /> : <p role="status">Loading...</p>}
  </main>;
}
