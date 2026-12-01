"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronRight, Copy, ExternalLink, FileText } from "lucide-react";
import { openFaloodStudio } from "@/lib/falood/openStudio";
import styles from "../CandidateApplicationWorkspace.module.css";

export interface CandidateApplicationRow {
  application_id: string;
  candidate_id?: string;
  candidate_name?: string;
  job_id: string;
  status_group: string;
  source_type: string | null;
  job_source: string;
  source_url: string | null;
  job_title: string;
  company_name: string;
  location: string | null;
  applied_at: string | null;
  next_action: string | null;
  tailored_resume_version_id: string | null;
  sharepoint_resume_url: string | null;
  application_resume_url: string | null;
  application_resume_filename: string | null;
  interview_stages: { round_number: number; round_type?: "screening" | "interview" }[] | null;
  has_preparation: boolean;
}

function shortId(value: string) {
  return value.slice(0, 8).toUpperCase();
}

function dateLabel(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" : new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function safeExternalUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function sourceLabel(row: CandidateApplicationRow) {
  if (row.source_type === "custom_interview") return "Custom interview";
  const source = (row.job_source || "Unknown").replace(/[_-]+/g, " ");
  return source[0].toUpperCase() + source.slice(1);
}

interface ApplicationRecordsTableProps {
  applications: CandidateApplicationRow[];
  candidateId?: string;
  showCandidate?: boolean;
  customInterviewOnly?: boolean;
  returnFilters?: string;
  onCustomInterviewEdit?: (application: CandidateApplicationRow) => void;
  onCustomInterviewRemove?: (application: CandidateApplicationRow) => void;
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  order: string;
  onSort: (column: string) => void;
  onPageChange: (page: number) => void;
}

export default function ApplicationRecordsTable({ applications, candidateId, showCandidate = false,
  customInterviewOnly = false, returnFilters = "", onCustomInterviewEdit, onCustomInterviewRemove,
  total, page, pageSize, sort, order, onSort, onPageChange }: ApplicationRecordsTableProps) {
  const [copiedJob, setCopiedJob] = useState("");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  function sortHeader(label: string, column: string) {
    return <th scope="col" aria-sort={sort === column ? (order === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={styles.sortHeader} onClick={() => onSort(column)}>
        {label} {sort !== column ? <ArrowUpDown size={12} /> : order === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
      </button>
    </th>;
  }
  return <>
    {!applications.length && <p className={styles.muted}>No applications match these filters.</p>}
            {!!applications.length && <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Application Records table">
              <table className={styles.recordsTable}>
                <thead><tr>
                  {showCandidate && sortHeader("Candidate", "candidate_name")}
                  {sortHeader("Company", "company_name")}
                  {sortHeader("Job role", "job_title")}
                  <th scope="col">Job ID</th><th scope="col">Source</th><th scope="col">Location</th><th scope="col">Resume</th>
                  {sortHeader("Status", "status")}
                  <th scope="col">Interview</th><th scope="col">Prep docs</th>
                  {sortHeader("Applied", "applied_at")}
                  <th scope="col">Next action</th>
                  <th scope="col">Actions</th>
                </tr></thead>
                <tbody>
              {applications.map((row) => {
                const postingUrl = safeExternalUrl(row.source_url);
                const resumeUrl = safeExternalUrl(row.application_resume_url);
                const sharepointUrl = safeExternalUrl(row.sharepoint_resume_url);
                const interviewStageCount = row.interview_stages?.length ?? 0;
                const screeningCount = row.interview_stages?.filter((item) => item.round_type === "screening").length ?? 0;
                const interviewCount = interviewStageCount - screeningCount;
                const roundSummary = [screeningCount && `Screening ${screeningCount}`, interviewCount && `Interview ${interviewCount}`]
                  .filter(Boolean).join(" · ");
                return (
                  <tr key={row.application_id}>
                    {showCandidate && <td className={styles.recordCandidate}><Link href={"/candidates/" + row.candidate_id}>{row.candidate_name || "Candidate"}</Link></td>}
                    <td className={styles.recordCompany}>{postingUrl ? <a className={styles.companyLink} href={postingUrl} target="_blank" rel="noreferrer" title="Open job posting">{row.company_name}</a> : row.company_name}</td>
                    <td className={styles.recordRole}><strong>{row.job_title}</strong></td>
                    <td className={styles.recordJobId}><button type="button" className={styles.jobId} title={`Copy ${row.job_id}`} aria-label={`Copy job ID ${row.job_id}`}
                      onClick={() => navigator.clipboard?.writeText(row.job_id).then(() => setCopiedJob(row.job_id), () => setCopiedJob(""))}>
                      {shortId(row.job_id)} {copiedJob === row.job_id ? <Check size={13} /> : <Copy size={13} />}
                    </button></td>
                    <td className={styles.sourceColumn}>{sourceLabel(row)}</td>
                    <td className={styles.recordLocation}>{row.location || "—"}</td>
                    <td><div className={styles.resumeLinks}>
                      {row.tailored_resume_version_id && <button type="button" className={styles.studioLink}
                        onClick={() => { if (row.tailored_resume_version_id) void openFaloodStudio("application_resume_version", row.tailored_resume_version_id); }}>
                        <FileText size={13} /> Studio
                      </button>}
                      {sharepointUrl && <a href={sharepointUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> SharePoint</a>}
                      {!sharepointUrl && resumeUrl && <a href={resumeUrl} target="_blank" rel="noreferrer" title={row.application_resume_filename || "Application resume"}>
                        <FileText size={13} /> Resume file
                      </a>}
                      {!row.tailored_resume_version_id && !resumeUrl && !sharepointUrl && "—"}
                    </div></td>
                    <td><span className={styles.tableStatus} data-status={row.status_group}>{row.status_group}</span></td>
                    <td>{interviewStageCount > 0 ? <span className={styles.interviewCount}>
                      <strong>{interviewStageCount} {interviewStageCount === 1 ? "stage" : "stages"}</strong>
                      <small>{roundSummary}</small>
                    </span> : "—"}</td>
                    <td><span className={styles.prepIndicator} data-ready={row.has_preparation}>
                      <span aria-hidden="true">{row.has_preparation && <Check size={12} />}</span>
                      {row.has_preparation ? "Yes" : "No"}
                    </span></td>
                    <td className={styles.recordApplied}>{dateLabel(row.applied_at)}</td>
                    <td className={styles.recordNextAction}>{row.next_action?.trim() || "—"}</td>
                    <td><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <Link className={styles.linkButton} href={"/candidates/" + (row.candidate_id || candidateId) + "/applications/" + row.application_id +
                        (returnFilters ? "?from=" + encodeURIComponent(returnFilters) : "")}
                        aria-label={"Details for " + row.job_title + " at " + row.company_name}>Show details <ChevronRight size={14} /></Link>
                      {customInterviewOnly && onCustomInterviewEdit && <button type="button" className={styles.linkButton}
                        onClick={() => onCustomInterviewEdit(row)} aria-label={"Edit custom interview " + row.job_title}>Edit</button>}
                      {customInterviewOnly && onCustomInterviewRemove && <button type="button" className={styles.linkButton}
                        onClick={() => onCustomInterviewRemove(row)} aria-label={"Remove custom interview " + row.job_title}>Remove</button>}
                    </div></td>
                  </tr>
                );
              })}
                </tbody>
              </table>
            </div>}
            {(pageCount > 1 || page > 1) && <div className={styles.pagination}>
              <span className={styles.muted}>{total.toLocaleString()} total · Page {page} of {pageCount}</span>
              <div className={styles.paginationButtons}>
                <button disabled={page <= 1} onClick={() => onPageChange(1)}>« First</button>
                <button disabled={page <= 1} onClick={() => onPageChange(page - 1)}>‹ Prev</button>
                {Array.from({ length: Math.min(pageCount, 5) }, (_, index) => {
                  const start = Math.max(1, Math.min(page - 2, pageCount - 4));
                  const number = start + index;
                  return number <= pageCount ? <button key={number} aria-current={number === page ? "page" : undefined}
                    className={number === page ? styles.pageNumberActive : styles.pageNumber}
                    onClick={() => onPageChange(number)}>{number}</button> : null;
                })}
                <button disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>Next ›</button>
                <button disabled={page >= pageCount} onClick={() => onPageChange(pageCount)}>Last »</button>
              </div>
            </div>}
  </>;
}
