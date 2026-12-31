"use client";
import { fetchWithSignature } from "@/lib/signedFetch";
import { notifyAiApplyQueue } from "@/lib/aiApplyQueueRefresh";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { openFaloodStudio } from "@/lib/falood/openStudio";
import { LEGACY_PAGE_FIT_BATCH_SIZE, STUDIO_PAGE_FIT_CHANNEL } from "@/lib/falood/studioPageFit";
import { formatPageFitSummary, formatScoreOutOfTen } from "@/lib/scoreScale";
import { ShieldAlert } from "lucide-react";
import { formatEligibilityRestrictionLabel } from "@/lib/jobEligibilityRestrictions";
import { EasyApplyBadge } from "@/components/EasyApplyBadge";
import type { EasyApplyCheck } from "@/lib/easyApply";
import { hiringPanelScoreText, missingQualificationFitDisplay, qualificationFitScoreText } from "@/lib/qualificationFitDisplay";
import { DEFAULT_QUEUE_SORT, QUEUE_ACTIVITY_WINDOWS, parseQueueSort, type QueueSort } from "@/lib/applicationQueueFilters";
import { ResumeQcDialog } from "./components/ResumeQcDialog";
import { WorkflowFindingsDialog } from "./components/WorkflowFindingsDialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { LegacyPageFitBatch, type LegacyPageFitResult } from "./components/LegacyPageFitBatch";
import { LinkedInWorkerSetup, type RegisteredBrowserWorker } from "./components/LinkedInWorkerActions";
import { QueueBrowserActions } from "./components/QueueBrowserActions";
import {
  QueueStageControl, QUEUE_STAGE_LABELS as AE_STAGE_LABELS,
  queueStagePresentation, queueStageSaveMessage, readQueueStageResponse,
} from "./components/QueueStageControl";
import { JobPostingLinks, RunBadge, RunDetails, RunTime } from "../ai-apply-queue/AiApplyActivity";
import { JobPlatformBadge } from "@/components/JobPlatformBadge";
import { JOB_PLATFORM_REGISTRY } from "@/lib/jobPlatformClassifier";
import { AE_QUEUE_FILTER, AE_QUEUE_LABEL, aeQueueTags, isAeQueueStage } from "@/lib/museQueue";
import { aiApplyActivityReason, aiApplyRunHref, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";

interface PageFitMetrics {
  pageCount: number;
  contentUtilization: number;
  bottomWhitespaceInches: number;
  overflow: boolean;
  readable: boolean;
  pageUtilizations?: number[];
  recommendation: "pass" | "trim" | "expand" | "manual_review";
}

interface QueueItem {
  id: string;
  ai_apply?: AiApplyActivity | null;
  ai_apply_enrolled?: boolean;
  ai_apply_manual_handoff_enabled?: boolean;
  app_number: number | null;
  status: string;
  assigned_by: string | null;
  assigned_to: string | null;
  assigned_by_user_id: string | null;
  assigned_to_user_id: string | null;
  assignment_note: string | null;
  assignment_due_at: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  review_status: "not_required" | "pending" | "approved" | "changes_requested";
  review_note: string | null;
  reviewed_at: string | null;
  applied_at: string | null;
  completed_at: string | null;
  next_action: string | null;
  proof_url: string | null;
  proof_filename: string | null;
  proof_uploaded_at: string | null;
  source_type: string | null;
  ae_stage: "in_ai_pipeline" | "ready_for_review" | "ready_for_application" | "ready_for_muse" | "grunter_apply" | "applied";
  ae_muse_stuck?: boolean;
  ae_waiting_worker?: boolean;
  effective_application_stage?: string | null;
  ae_review_pending_since?: string | null;
  ae_stage_updated_at: string | null;
  ae_stage_updated_by_name: string | null;
  ae_reviewed_by_name: string | null;
  ae_reviewed_at: string | null;
  ae_applied_by_name: string | null;
  ae_applied_at: string | null;
  resume_approval_required?: boolean;
  approved_resume_export_id?: string | null;
  approved_resume_archive_pending?: boolean | null;
  approved_resume_archive_state?: string | null;
  pdf_refresh_state?: string | null;
  pdf_refresh_error?: string | null;
  candidates: { id: string; name: string; status?: string; pipeline_stage?: string; email: string | null; phone: string | null; resume_url: string | null; resume_filename: string | null; candidate_number: number | null; avatar_url: string | null } | null;
  jobs: { id: string; title: string; company: string | null; location: string | null; is_active?: boolean; source_url: string | null; apply_url?: string | null; job_category: string | null; category_relevance_score: number | null; job_number: number | null; eligibility_restricted?: boolean | null; requires_citizenship?: boolean | null; citizenship_countries?: string[] | null; export_control_restricted?: boolean | null; eligibility_restriction_evidence?: string | null; easy_apply?: EasyApplyCheck | null; listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null; application_platform_id?: string | null; application_platform_status?: string | null; application_route?: import("@/lib/aiApplyQueueDisplay").ApplicationRouteProjection | null; application_routes_enabled?: boolean } | null;
  workflow_status?: string | null;
  workflow_id?: string | null;
  workflow_stage?: number | null;
  workflow_score?: number | null;
  hiring_panel_ats_score?: number | null;
  hiring_panel_recruiter_score?: number | null;
  hiring_panel_role_fit_score?: number | null;
  hiring_panel_truth_score?: number | null;
  qualification_fit_score?: number | null;
  qualification_fit_score_min?: number | null;
  qualification_fit_score_max?: number | null;
  qualification_fit_status?: string | null;
  qualification_fit_evidence_coverage?: number | null;
  qualification_fit_job_grounding_coverage?: number | null;
  average_score?: number | null;
  one_page_fit_score?: number | null;
  page_fit_metrics?: PageFitMetrics | null;
  page_fit_read_at?: string;
  page_fit_resume_updated_at?: string | null;
  workflow_resume_version_id?: string | null;
  workflow_resume_title?: string | null;
  base_resume_id?: string | null;
  resume_generation_status?: string | null;
  resume_qc_status?: "qualified" | "doubt" | "unqualified" | null;
  resume_qc_changed_at?: string | null;
  resume_qc_changed_by_name?: string | null;
  resume_qc_eligible?: boolean;
  resume_qc_has_notes?: boolean;
}

interface TeamUser {
  user_id: string;
  email: string | null;
  display_name: string;
  role: string;
}


interface QueueStats {
  all: number;
  mine: number;
  pendingAeReview: number;
  withMuse: number;
  withAes: number;
  aiPipeline: number;
  failed: number;
}

interface LiveQueueWorkflow {
  id: string;
  application_id: string;
  status: string;
  current_stage: number;
  match_score: number | null;
}

type TabView = "all" | "mine" | "ae_review" | "with_muse" | "with_ae" | "workflow" | "failed";

const STATUS_ICONS: Record<string, string> = {
  assigned: "📋",
  stacked: "📚",
  in_progress: "🔨",
  applied: "✅",
};

function openCopilotForApplication(item: QueueItem) {
  const sourceUrl = item.jobs?.source_url;
  if (!sourceUrl) {
    alert("This application log has no external application URL yet. Add the ATS URL to open Copilot.");
    return;
  }
  const url = new URL(sourceUrl, window.location.origin);
  url.hash = `talentos_application_id=${encodeURIComponent(item.id)}`;
  window.open(url.toString(), "_blank", "noopener,noreferrer");
}

// AE hand-off funnel, replacing the old one-way "✅ Applied" button. Both AEs
// and managers can move a ticket between any of these (see PATCH /api/applications/[id]),
// which auto-advances in_ai_pipeline -> ready_for_review on its own once Final
// Polish finishes; the rest is a manual toggle either role can drive.
const STAGE_FILTER_LABELS: Record<string, string> = {
  in_ai_pipeline: AE_STAGE_LABELS.in_ai_pipeline,
  ready_for_review: AE_STAGE_LABELS.ready_for_review,
  [AE_QUEUE_FILTER]: AE_STAGE_LABELS.ready_for_application,
  ready_for_muse: AE_STAGE_LABELS.ready_for_muse,
  applied: AE_STAGE_LABELS.applied,
  screening: "📞 Screening",
  interview: "💬 Interview",
  offer: "🎉 Offer",
  rejected: "❌ Rejected",
  withdrawn: "🚫 Withdrawn",
};

const RESUME_QC_STYLES: Record<"qualified" | "doubt" | "unqualified", { background: string; border: string; color: string; label: string }> = {
  qualified: { background: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.5)", color: "#6ee7b7", label: "Qualified" },
  doubt: { background: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.5)", color: "#fbbf24", label: "Doubt" },
  unqualified: { background: "rgba(244,63,94,0.14)", border: "rgba(244,63,94,0.5)", color: "#fda4af", label: "Unqualified" },
};

// Drag-to-resize column widths (persisted to localStorage) — order here
// must match the <colgroup>/<th> order in the table below.
// v3: widen Scores so Avg, ATS, Fit, and Final are readable together, and
// retire saved v2 widths so existing browsers pick up the improved default.
const COLUMN_WIDTHS_STORAGE_KEY = "aq-column-widths-v3";
const MIN_COLUMN_WIDTH = 50;
const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  checkbox: 32,
  candidate: 205,
  job: 205,
  aiPipeline: 158,
  score: 200,
  resumeQc: 150,
  stage: 200,
  owner: 120,
  due: 78,
  ticketJobIds: 162,
  resumeIds: 162,
  actions: 208,
};
const COLUMN_ORDER = [
  "checkbox", "candidate", "job", "aiPipeline", "score", "resumeQc", "stage", "owner", "due",
  "ticketJobIds", "resumeIds", "actions",
];

/** Thin draggable strip pinned to a <th>'s right edge. Mouse-drag only
 *  (matches this app's desktop-oriented admin-tool scope elsewhere). */
function ColumnResizeHandle({ columnId, currentWidth, onResize }: { columnId: string; currentWidth: number; onResize: (id: string, width: number) => void }) {
  function onMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = currentWidth;
    function onMouseMove(ev: MouseEvent) {
      onResize(columnId, startWidth + (ev.clientX - startX));
    }
    function onMouseUp() {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  }
  return (
    <span
      onMouseDown={onMouseDown}
      title="Drag to resize column"
      style={{
        position: "absolute", top: 0, right: -3, bottom: 0, width: 6,
        cursor: "col-resize", userSelect: "none", zIndex: 1,
      }}
    />
  );
}

// current_stage is 0-indexed into APPLICATION_AGENT_IDS (resume_forge,
// hiring_panel, final_polish) - it names the stage currently running/about
// to run, not a count of completed stages. Resume Forge's stage now also
// does the job-analysis work Job Lens used to do as its own stage (see
// resumeForge.ts's analyzeJob()), so there is no separate "Job Lens" label
// here anymore - it's covered by the Resume Forge label. Confirmed live
// (pre-merge): this table previously shifted every label by one (stage 1
// shown as "Job Lens" while the actual stage_run row was already
// application_resume_forge), making the whole batch look stuck a step
// earlier than it actually was - keep these indices matched exactly to
// current_stage, not to any assumption about label order. "Queued" isn't a
// stage at all - that's conveyed by the separate wfStatus badge next to this
// label.
const WORKFLOW_LABELS: Record<number, string> = {
  0: "📝 Resume Forge",
  1: "👥 Hiring Panel",
  2: "✨ Final Polish",
};

// same convention as src/app/candidates/page.tsx -- keep in sync if that one changes
function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
}

/** One labeled ID row with an explicit copy button (rather than a bare
 *  click-anywhere-to-copy span) so the copy action is actually discoverable. */
function CopyableId({ label, value }: { label: string; value: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  if (!value) {
    return (
      <div className="id-pair-row">
        <span className="id-pair-label">{label}</span>
        <span className="text-muted" style={{ fontSize: 12 }}>—</span>
      </div>
    );
  }
  return (
    <div className="id-pair-row">
      <span className="id-pair-label">{label}</span>
      <span className="id-pair-value" title={value}>{value.slice(0, 8)}…</span>
      <button
        type="button"
        className={copied ? "id-pair-copy copied" : "id-pair-copy"}
        title={`Copy ${label} ID`}
        aria-label={`Copy ${label} ID`}
        onClick={() => {
          navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "✓" : "⧉"}
      </button>
    </div>
  );
}

export default function ApplicationQueuePage({ searchParams }: { searchParams?: { applicationId?: string | string[] } }) {
  const target = searchParams?.applicationId;
  const ticketId = Array.isArray(target) ? "" : target;
  return <ApplicationQueue key={ticketId ?? "queue"} ticketId={ticketId} />;
}

function ApplicationQueue({ ticketId }: { ticketId?: string }) {
  const loadRequestRef = useRef(0);
  const foregroundLoadRef = useRef<number | null>(null);
  const refreshAfterLoadRef = useRef(false);
  const requestedPageRef = useRef(1);
  const currentQueryRef = useRef("");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [legacyPageFit, setLegacyPageFit] = useState<Record<string, LegacyPageFitResult>>({});
  const recordLegacyPageFit = useCallback((results: LegacyPageFitResult[]) => {
    setLegacyPageFit((previous) => ({
      ...previous,
      ...Object.fromEntries(results.map((result) => [result.target.id, result])),
    }));
  }, []);
  const legacyBatch = items.flatMap((item) => {
    const versionId = item.workflow_resume_version_id;
    if (!versionId || item.page_fit_metrics?.pageUtilizations?.length) return [];
    const key = legacyPageFitKey(item);
    return legacyPageFit[item.id]?.target.key === key ? [] : [{
      id: item.id, versionId, updatedAt: item.page_fit_resume_updated_at, key,
    }];
  }).slice(0, LEGACY_PAGE_FIT_BATCH_SIZE);
  // Mirrors `items` for the page-fit poller below, which needs the current
  // list of resume-bearing ids inside a long-lived setInterval closure
  // without re-registering the interval on every items change.
  const itemsRef = useRef<QueueItem[]>([]);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [me, setMe] = useState<{ profile: { user_id: string; role: string } } | null>(null);
  const [statsLoaded, setStatsLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/users", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted && data) setUsers(data); })
      .catch(() => {});
    void fetch("/api/bootstrap", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted && data) setMe(data); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const [registeredWorkers, setRegisteredWorkers] = useState<RegisteredBrowserWorker[] | null>(null);
  const [aiApplyEnabled, setAiApplyEnabled] = useState(false);
  const [applicationRoutesEnabled, setApplicationRoutesEnabled] = useState(false);
  const [workerListVersion, setWorkerListVersion] = useState(0);
  const [setupRequested, setSetupRequested] = useState(false);
  const [setupLoaded, setSetupLoaded] = useState(false);
  const workerManager = me?.profile?.role === "admin" || me?.profile?.role === "manager";
  useEffect(() => {
    const readTarget = () => setSetupRequested(window.location.hash === "#worker-setup");
    readTarget();
    window.addEventListener("hashchange", readTarget);
    window.addEventListener("popstate", readTarget);
    return () => {
      window.removeEventListener("hashchange", readTarget);
      window.removeEventListener("popstate", readTarget);
    };
  }, []);
  useEffect(() => {
    if (!workerManager) {
      setRegisteredWorkers(null);
      return;
    }
    const controller = new AbortController();
    setSetupLoaded(false);
    void fetch("/api/browser-worker/v3/jobs", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) setRegisteredWorkers(data?.enabled === true && Array.isArray(data.workers) ? data.workers : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRegisteredWorkers(null);
      }).finally(() => {
        if (!controller.signal.aborted) setSetupLoaded(true);
      });
    return () => controller.abort();
  }, [workerManager, workerListVersion]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<QueueStats>({ all: 0, mine: 0, pendingAeReview: 0, withMuse: 0, withAes: 0, aiPipeline: 0, failed: 0 });
  const [stageFilter, setStageFilter] = useState("");
  const [fitScoreFilter, setFitScoreFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [reviewFilter, setReviewFilter] = useState("");
  const [qcStatusFilter, setQcStatusFilter] = useState("");
  const [workModeFilter, setWorkModeFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [routeStatusFilter, setRouteStatusFilter] = useState("");
  const [destinationPlatformFilter, setDestinationPlatformFilter] = useState("");
  const [viewFilter, setViewFilter] = useState<TabView>("all");
  const [candidateFilter, setCandidateFilter] = useState("");
  const [timeWindow, setTimeWindow] = useState("");
  const [sort, setSort] = useState<QueueSort>(DEFAULT_QUEUE_SORT);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [filterCandidates, setFilterCandidates] = useState<{ id: string; name: string }[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const ticketNumber = new URLSearchParams(window.location.search).get("ticket");
    if (ticketNumber && /^\d{1,12}$/.test(ticketNumber)) {
      setSearchInput(`A#${ticketNumber}`);
      setSearch(`A#${ticketNumber}`);
    }
  }, []);
  const [pageInput, setPageInput] = useState("");
  const [pageError, setPageError] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string; aiTicket?: string } | null>(null);
  const [pendingStages, setPendingStages] = useState<Record<string, string>>({});
  const [resumeStageErrors, setResumeStageErrors] = useState<Record<string, string>>({});
  const [approvalConfirmation, setApprovalConfirmation] = useState<{ item: QueueItem; revision: string; stage: string } | null>(null);
  const approvalTrigger = useRef<HTMLSelectElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOwnerId, setBulkOwnerId] = useState("");
  const [editing, setEditing] = useState<QueueItem | null>(null);
  const [resumeQcItem, setResumeQcItem] = useState<QueueItem | null>(null);

  // Transfer can target candidates who have no tickets in the queue yet.
  const [transferQuery, setTransferQuery] = useState("");
  // compact=1 candidate search doesn't return email (see /api/candidates
  // route.ts's `columns` branch) - id/name is all there is to show here.
  const [transferResults, setTransferResults] = useState<{ id: string; name: string }[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState<{ id: string; name: string } | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);

  const [findingsItem, setFindingsItem] = useState<QueueItem | null>(null);
  const findingsTrigger = useRef<HTMLElement | null>(null);
  const [faloodOpen, setFaloodOpen] = useState<string | null>(null);
  const [faloodResumes, setFaloodResumes] = useState<Record<string, any[]>>({});

  // Per-user drag-resizable column widths, persisted so the layout survives
  // a reload. Loaded client-side only (localStorage isn't available during
  // SSR) - starts from defaults, then overridden once mounted if a saved
  // set exists.
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(DEFAULT_COLUMN_WIDTHS);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(COLUMN_WIDTHS_STORAGE_KEY);
      if (saved) setColumnWidths((prev) => ({ ...prev, ...JSON.parse(saved) }));
    } catch { /* ignore corrupt/unavailable storage */ }
  }, []);
  function resizeColumn(id: string, nextWidth: number) {
    setColumnWidths((prev) => {
      const next = { ...prev, [id]: Math.max(MIN_COLUMN_WIDTH, Math.round(nextWidth)) };
      try { localStorage.setItem(COLUMN_WIDTHS_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  function buildParams(pn: number) {
    const p = new URLSearchParams();
    p.set("page", String(pn));
    p.set("pageSize", String(pageSize));
    if (ticketId !== undefined) {
      p.set("applicationId", ticketId);
      return p;
    }
    if (search) p.set("search", search);
    if (candidateFilter) p.set("candidate_id", candidateFilter);
    if (stageFilter) p.set("stage", stageFilter);
    if (fitScoreFilter) p.set("fit_score", fitScoreFilter);
    if (ownerFilter) p.set("owner", ownerFilter);
    if (priorityFilter) p.set("priority", priorityFilter);
    if (reviewFilter) p.set("review", reviewFilter);
    if (qcStatusFilter) p.set("qc_status", qcStatusFilter);
    if (workModeFilter) p.set("work_mode", workModeFilter);
    if (platformFilter) p.set("platform", platformFilter);
    if (applicationRoutesEnabled && routeStatusFilter) p.set("routeStatus", routeStatusFilter);
    if (applicationRoutesEnabled && destinationPlatformFilter) p.set("destinationPlatform", destinationPlatformFilter);
    if (viewFilter !== "all") p.set("view", viewFilter);
    if (timeWindow) p.set("time_window", timeWindow);
    if (sort !== DEFAULT_QUEUE_SORT) {
      p.set("sort", sort);
      p.set("direction", sortDirection);
    }
    return p;
  }
  // Track filters independently of the displayed page. A page render must
  // not invalidate a deferred refresh already requesting that same page.
  currentQueryRef.current = buildParams(1).toString();

  // isBackgroundPoll = true means this load was triggered by the silent
  // auto-poll below, not a real filter change or user action - it must not
  // clobber whatever the user currently has open (selections, expanded
  // workflow row, Falood panel), or every poll tick collapses their UI.
  async function load(pn: number = page, clearFeedback = true, isBackgroundPoll = false) {
    // A mutation refresh must not cancel a user's navigation or filter reset.
    if (isBackgroundPoll && foregroundLoadRef.current !== null) {
      refreshAfterLoadRef.current = true;
      return;
    }
    const currentQuery = currentQueryRef.current;
    const params = new URLSearchParams(currentQuery);
    params.set("page", String(pn));
    params.set("deferStats", "1");
    const requestId = ++loadRequestRef.current;
    if (!isBackgroundPoll) {
      foregroundLoadRef.current = requestId;
      requestedPageRef.current = pn;
      setLoading(true);
      if (ticketId === undefined) setStatsLoaded(false);
    }
    if (clearFeedback) setFeedback(null);
    try {
      const queueRes = await fetch(`/api/application-queue?${params}`, { cache: "no-store" });
      if (!queueRes.ok) {
        const errorBody = await queueRes.json().catch(() => null);
        const fallback = ticketId !== undefined
          ? "Could not open the requested ticket. Check its link and your access."
          : "Could not load queue.";
        throw new Error(typeof errorBody?.error === "string" ? errorBody.error : fallback);
      }
      const data = await queueRes.json();
      if (requestId !== loadRequestRef.current || currentQuery !== currentQueryRef.current) return;
      setAiApplyEnabled(data.aiApplyEnabled === true);
      setApplicationRoutesEnabled(data.applicationRoutesEnabled === true);
      const newTotal = data.total ?? 0;
      const tp = Math.max(1, Math.ceil(newTotal / pageSize));
      if (data.totalProvisional !== true && pn > tp && pn > 1) return load(tp, clearFeedback, isBackgroundPoll);
      setItems((previous) => {
        const byId = new Map(previous.map((item) => [item.id, item]));
        return ((data.items ?? []) as QueueItem[]).map((item) => {
          const current = byId.get(item.id);
          if (!current || current.workflow_resume_version_id !== item.workflow_resume_version_id ||
              !isNewerPageFitRead(current.page_fit_read_at, item.page_fit_read_at)) return item;
          return {
            ...item,
            one_page_fit_score: current.one_page_fit_score,
            page_fit_metrics: current.page_fit_metrics,
            page_fit_read_at: current.page_fit_read_at,
            page_fit_resume_updated_at: current.page_fit_resume_updated_at,
          };
        });
      });
      setTotal(newTotal);
      if (ticketId === undefined) {
        const statsParams = new URLSearchParams(currentQuery);
        statsParams.set("statsOnly", "1");
        void fetch(`/api/application-queue?${statsParams}`, { cache: "no-store" })
          .then(async (response) => {
            if (!response.ok) throw new Error("Queue counts are temporarily unavailable.");
            return response.json();
          })
          .then((summary) => {
            if (requestId !== loadRequestRef.current || currentQuery !== currentQueryRef.current) return;
            setTotal(summary.total ?? 0);
            setStats(summary.stats ?? { all: 0, mine: 0, pendingAeReview: 0, withMuse: 0, withAes: 0, aiPipeline: 0, failed: 0 });
            setStatsLoaded(true);
          })
          .catch(() => {
            if (requestId === loadRequestRef.current && currentQuery === currentQueryRef.current) setStatsLoaded(false);
          });
      }
      if (isBackgroundPoll) {
        const visibleIds = new Set<string>((data.items ?? []).map((item: QueueItem) => item.id));
        setSelected((current) => new Set([...current].filter((id) => visibleIds.has(id))));
      } else {
        setSelected(new Set());
        setFaloodOpen(null);
        setFindingsItem(null);
        setFaloodResumes({});
      }
      setPage(pn);
      requestedPageRef.current = pn;
    } catch (err: any) {
      if (requestId === loadRequestRef.current) setFeedback({ kind: "error", text: err.message || "Load failed." });
    } finally {
      if (foregroundLoadRef.current === requestId) {
        foregroundLoadRef.current = null;
        if (refreshAfterLoadRef.current) {
          refreshAfterLoadRef.current = false;
          void refreshQueueInPlace();
        }
      }
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }

  // Real-time, in-place row updates - deliberately never call load() for
  // these. load() replaces `items` wholesale and (outside isBackgroundPoll)
  // resets selection/expanded-row UI state, which reads as a full page
  // reload even though `page` itself doesn't change - exactly what made
  // delete/retry/regenerate feel like they bounced the user back to the
  // start. Patching `items` directly keeps scroll position, filters, and
  // every other row's state untouched.
  function removeItemsLocally(ids: string[]) {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setItems((prev) => prev.filter((i) => !idSet.has(i.id)));
    setTotal((prev) => Math.max(0, prev - ids.length));
  }
  function patchItemLocally(id: string, patch: Partial<QueueItem>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function refreshQueueInPlace() {
    return load(requestedPageRef.current, false, true);
  }

  useEffect(() => {
    if (!aiApplyEnabled) return;
    let refreshing = false;
    async function refreshVisibleQueue() {
      if (document.visibilityState !== "visible" || refreshing) return;
      refreshing = true;
      try { await refreshQueueInPlace(); } finally { refreshing = false; }
    }
    const interval = setInterval(refreshVisibleQueue, 30000);
    window.addEventListener("focus", refreshVisibleQueue);
    return () => { clearInterval(interval); window.removeEventListener("focus", refreshVisibleQueue); };
  }, [aiApplyEnabled]);

  const hasOtherActiveFilters = Boolean(searchInput || candidateFilter || stageFilter || fitScoreFilter || ownerFilter || priorityFilter || reviewFilter || qcStatusFilter || workModeFilter || platformFilter || routeStatusFilter || destinationPlatformFilter);
  const hasActiveFilters = hasOtherActiveFilters || Boolean(timeWindow) || viewFilter !== "all";
  const activityWindow = QUEUE_ACTIVITY_WINDOWS.find((window) => window.value === timeWindow);
  const activityEvent = viewFilter === "failed" ? "workflow failure time"
    : viewFilter === "ae_review" || stageFilter === "ready_for_review" ? "entry into AE review" : "ticket log time";

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setCandidateFilter("");
    setStageFilter("");
    setFitScoreFilter("");
    setOwnerFilter("");
    setPriorityFilter("");
    setReviewFilter("");
    setQcStatusFilter("");
    setWorkModeFilter("");
    setPlatformFilter("");
    setRouteStatusFilter("");
    setDestinationPlatformFilter("");
    setTimeWindow("");
    setViewFilter("all");
  }

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!transferQuery.trim()) { setTransferResults([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/candidates?compact=1&pageSize=20&search=${encodeURIComponent(transferQuery.trim())}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : []))
        .then((data) => setTransferResults(Array.isArray(data) ? data : (data.items ?? [])))
        .catch(() => setTransferResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [transferQuery]);

  useEffect(() => {
    fetch("/api/application-queue?options=candidates", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setFilterCandidates(Array.isArray(data) ? data : (data.items ?? [])))
      .catch(console.error);
  }, []);

  useEffect(() => { load(1); }, [search, candidateFilter, stageFilter, fitScoreFilter, ownerFilter, priorityFilter, reviewFilter, qcStatusFilter, workModeFilter, platformFilter, routeStatusFilter, destinationPlatformFilter, applicationRoutesEnabled, viewFilter, timeWindow, sort, sortDirection, pageSize]);

  // Lightweight live-update: instead of re-fetching the whole queue (which
  // resets scroll/selection and feels like a page reload), poll just the
  // latest workflows and patch matching rows in place by application ID.
  // This is also what nudges genuinely stuck workflows forward — see
  // /api/application-ai-workflows/active's own opportunistic-dispatch
  // comment: a burst of tickets created together can sit at
  // status='queued' indefinitely with nothing else to drive them, since
  // the in-process chain-dispatch between stages doesn't reliably survive
  // on Cloudflare Workers and the GitHub Actions cron safety net has been
  // observed running 30-40 minutes apart instead of ~5. Anyone with this
  // page open becomes a much faster safety net than the cron gap.

  useEffect(() => {
    let polling = false;
    let stopped = false;
    const interval = setInterval(async () => {
      if (polling) return;
      polling = true;
      const visibleRows = new Map(itemsRef.current.map((item) => [item.id, item]));
      const loadId = loadRequestRef.current;
      // Previously gated on itemsRef already showing an active
      // workflow_status before even asking the server - a stale/incomplete
      // initial snapshot (e.g. applications created via a different flow,
      // or a race between application creation and this page's load) meant
      // the poller silently never checked at all. Always poll instead; the
      // request is cheap and this is what actually finds newly-queued work.
      try {
        const res = await fetch("/api/application-ai-workflows/active?view=application-queue", { cache: "no-store" });
        if (!res.ok) return;
        const data: { workflows?: LiveQueueWorkflow[]; needsDispatch?: boolean } = await res.json();
        if (stopped || loadId !== loadRequestRef.current) return;

        // Server-side self-dispatch (the Worker fetching its own URL from
        // within this same GET request) is unreliable in production -
        // confirmed live, a batch of workflows sat queued for 5+ minutes
        // despite this exact polling running the whole time. A real
        // client-initiated POST never failed once in the same testing, so
        // fire it directly instead of hoping the server-side one landed.
        if (data.needsDispatch) {
          fetch("/api/application-ai-workflows/dispatch", { method: "POST" }).catch(() => {});
        }

        const byApplicationId = new Map((data.workflows ?? []).map((workflow) => [workflow.application_id, workflow]));
        const needsAppRefresh: LiveQueueWorkflow[] = [];
        for (const [id, item] of visibleRows) {
          const workflow = byApplicationId.get(id);
          if (!workflow) continue;
          const wasActive = item.workflow_status === "queued" || item.workflow_status === "running";
          const terminal = ["completed", "failed", "cancelled"].includes(workflow.status);
          // Retry reading completion data if the resume link has yet to arrive.
          const missingCompletionData = workflow.status === "completed" &&
            (item.workflow_id !== workflow.id || item.resume_generation_status !== "ready" || !item.workflow_resume_version_id);
          if ((wasActive && terminal) || missingCompletionData) needsAppRefresh.push(workflow);
        }

        setItems((prev) =>
          prev.map((item) => {
            const wf = byApplicationId.get(item.id);
            const before = visibleRows.get(item.id);
            // A workflow action may have updated the row while the poll was in flight.
            if (!wf || !before || before.workflow_id !== item.workflow_id ||
                before.workflow_status !== item.workflow_status || before.workflow_stage !== item.workflow_stage) return item;
            return {
              ...item,
              workflow_id: wf.id,
              workflow_status: wf.status,
              workflow_stage: wf.current_stage,
              workflow_score: wf.match_score ?? (item.workflow_id === wf.id ? item.workflow_score : null),
            };
          })
        );

        // A workflow that just finished (or is still missing its resume link -
        // see stillMissingCompletionData above) needs its application row
        // re-read (resume_generation_status, tailored_resume_version_id, proof
        // fields aren't on the active-workflows list) - fetched per-row so
        // only that card updates, not the whole grid.
        for (const workflow of needsAppRefresh) {
          fetch(`/api/applications/${workflow.application_id}`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((fresh) => {
              if (!fresh || stopped || loadId !== loadRequestRef.current) return;
              setItems((prev) =>
                prev.map((it) =>
                  it.id === workflow.application_id && it.workflow_id === workflow.id && it.workflow_status === workflow.status
                    ? {
                        ...it,
                        resume_generation_status: fresh.resume_generation_status,
                        workflow_resume_version_id: fresh.tailored_resume_version_id ?? it.workflow_resume_version_id,
                        ...(fresh.tailored_resume_version_id && fresh.tailored_resume_version_id !== it.workflow_resume_version_id
                          ? { page_fit_metrics: null, one_page_fit_score: null, page_fit_read_at: undefined, page_fit_resume_updated_at: undefined }
                          : {}),
                      }
                    : it
                )
              );
            })
            .catch(() => {});
        }
      } catch {} finally {
        polling = false;
      }
    }, 6000);

    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, []);

  // Refresh immediately after a save in another tab. Polling also covers
  // changes by other users and saves made while a tab is closing.
  useEffect(() => {
    let request: AbortController | null = null;
    const refresh = async (supersede = false) => {
      if (request && !supersede) return;
      const ids = itemsRef.current
        .filter((it) => it.workflow_resume_version_id)
        .map((it) => it.id);
      if (ids.length === 0) return;
      request?.abort();
      const current = new AbortController();
      request = current;
      const loadId = loadRequestRef.current;
      try {
        const res = await fetch(`/api/application-queue/page-fit?ids=${ids.join(",")}`, {
          cache: "no-store",
          signal: current.signal,
        });
        if (!res.ok) return;
        const data: { items: Array<Pick<QueueItem, "id" | "one_page_fit_score" | "page_fit_metrics" | "page_fit_read_at" | "page_fit_resume_updated_at"
          | "pdf_refresh_state" | "pdf_refresh_error" | "approved_resume_export_id" | "approved_resume_archive_pending" | "approved_resume_archive_state"> & {
          resume_version_id: string | null;
        }> } = await res.json();
        if (current.signal.aborted || loadId !== loadRequestRef.current) return;
        const byId = new Map((data.items ?? []).map((row) => [row.id, row]));
        setItems((prev) =>
          prev.map((item) => {
            const fresh = byId.get(item.id);
            if (!fresh || fresh.resume_version_id !== item.workflow_resume_version_id ||
                isNewerPageFitRead(item.page_fit_read_at, fresh.page_fit_read_at)) return item;
            return {
              ...item,
              one_page_fit_score: fresh.one_page_fit_score,
              page_fit_metrics: fresh.page_fit_metrics,
              page_fit_read_at: fresh.page_fit_read_at,
              page_fit_resume_updated_at: fresh.page_fit_resume_updated_at,
              pdf_refresh_state: fresh.pdf_refresh_state,
              pdf_refresh_error: fresh.pdf_refresh_error,
              approved_resume_export_id: fresh.approved_resume_export_id,
              approved_resume_archive_pending: fresh.approved_resume_archive_pending,
              approved_resume_archive_state: fresh.approved_resume_archive_state,
              resume_approval_required: fresh.approved_resume_export_id ? false : item.resume_approval_required,
            };
          })
        );
      } catch {
        // The next refresh retries transient failures.
      } finally {
        if (request === current) request = null;
      }
    };
    const interval = setInterval(() => void refresh(), 6000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(STUDIO_PAGE_FIT_CHANNEL);
    if (channel) channel.onmessage = ({ data }) => {
      if (itemsRef.current.some((item) => item.workflow_resume_version_id === data)) void refresh(true);
    };
    return () => {
      request?.abort();
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      channel?.close();
    };
  }, []);

  const userMap = new Map(users.map((u) => [u.user_id, u]));
  const ownerLabel = (item: QueueItem) => {
    const u = item.assigned_to_user_id ? userMap.get(item.assigned_to_user_id) : null;
    return u?.display_name || u?.email || item.assigned_to || "Unassigned";
  };
  const assignmentOwners = [...users].sort((a, b) => ((a.role === "application_engineer" ? 0 : 1) - (b.role === "application_engineer" ? 0 : 1)) || (a.display_name || "").localeCompare(b.display_name || ""));
  
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function goToPage(inputVal: string) {
    const n = parseInt(inputVal);
    if (isNaN(n) || n < 1) {
      setPageError("Enter a valid page number");
      return;
    }
    if (n > totalPages) {
      setPageError(`Page must be 1–${totalPages}`);
      return;
    }
    setPageError("");
    setPageInput("");
    load(n);
  }

  function renderPagination(options: { marginTop: number; marginBottom: number }) {
    if (total <= 0) return null;
    return (
      <div className="filter-bar" style={{ justifyContent: "center", alignItems: "center", gap: 6, marginTop: options.marginTop, marginBottom: options.marginBottom }}>
        <button className="btn-compact" onClick={() => load(page - 1)} disabled={loading || page <= 1}>Prev</button>
        {(() => {
          const pages: Array<number | string> = [];
          if (totalPages <= 7) {
            for (let i = 1; i <= totalPages; i++) pages.push(i);
          } else if (page <= 4) {
            pages.push(1, 2, 3, 4, 5, "...", totalPages);
          } else if (page >= totalPages - 3) {
            pages.push(1, "...", totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
          } else {
            pages.push(1, "...", page - 1, page, page + 1, "...", totalPages);
          }
          return pages.map((entry, index) => (
            <button
              key={`${entry}-${index}`}
              className={`btn-compact ${entry === page ? "btn-primary" : ""}`}
              onClick={() => typeof entry === "number" && entry !== page ? load(entry) : undefined}
              disabled={loading || entry === "..."}
              style={{
                minWidth: 36, textAlign: "center",
                cursor: entry === "..." || entry === page ? "default" : "pointer",
                padding: "6px 12px", background: entry === "..." ? "transparent" : undefined,
                border: entry === "..." ? "none" : undefined, opacity: entry === "..." ? 0.7 : undefined,
              }}
            >{entry}</button>
          ));
        })()}
        <button className="btn-compact" onClick={() => load(page + 1)} disabled={loading || page >= totalPages}>Next</button>
        <span className="text-muted" style={{ marginLeft: 16, fontSize: 13 }}>Page</span>
        <input
          className="input"
          type="number"
          min={1}
          max={totalPages}
          value={pageInput}
          onChange={(e) => { setPageInput(e.target.value); setPageError(""); }}
          onKeyDown={(e) => { if (e.key === "Enter") goToPage(pageInput); }}
          placeholder={`1–${totalPages}`}
          style={{ width: 70, padding: "5px 8px", fontSize: 13 }}
        />
        <button className="btn-compact" onClick={() => goToPage(pageInput)} style={{ padding: "5px 12px", fontSize: 13 }}>Go</button>
        {pageError && <span className="form-error" style={{ fontSize: 12, marginLeft: 6 }}>{pageError}</span>}
      </div>
    );
  }
  const selectedItems = items.filter(i => selected.has(i.id));
  const today = new Date().toISOString().slice(0, 10);
  const isManager = ["admin", "manager"].includes(me?.profile?.role ?? "");
  const isAdmin = me?.profile?.role === "admin";

  function toggleOne(id: string) {
    setSelected(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  function toggleAll() {
    setSelected(p => p.size === items.length ? new Set() : new Set(items.map(i => i.id)));
  }

  async function startApplication(id: string) {
    setActionLoading(`${id}:in_progress`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/applications/${id}`, { method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "in_progress", completed_at: null }) });
      setActionLoading(null);
      if (!res.ok) { const d = await res.json().catch(() => ({})); setFeedback({ kind: "error", text: d.error || "Update failed." }); return; }
      setFeedback({ kind: "success", text: "Application started." });
      load(page, false);
    } catch (err: any) { setActionLoading(null); setFeedback({ kind: "error", text: err.message || "Network error." }); }
  }

  async function changeAeStage(id: string, stage: string, approvalRevision?: string) {
    const currentItem = items.find(item => item.id === id);
    const currentStage = currentItem && queueStagePresentation(currentItem);
    if (currentStage?.conflict || currentStage?.unknown) {
      setFeedback({ kind: "error", text: "Check the ticket history with a manager before changing the stage." });
      return;
    }
    setPendingStages(prev => ({ ...prev, [id]: stage }));
    setFeedback(null);
    try {
      const res = await fetch(`/api/applications/${id}`, {
        method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ae_stage: stage,
          ...(approvalRevision && { approve_resume: true, resume_approval_revision: approvalRevision }),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const error = data.error || "Update failed.";
        if (data.code === "resume_release_required") {
          const item = items.find(row => row.id === id);
          const revision = typeof data.resume_approval_revision === "string" && data.resume_approval_revision;
          if (!approvalRevision && item && revision) {
            setItems(prev => prev.map(row => row.id === id ? { ...row, resume_approval_required: true } : row));
            setApprovalConfirmation({ item, revision, stage });
            return;
          }
        }
        // A refusal to send to Muse also shows on the row, where the AE is looking.
        if (stage === "ready_for_muse") {
          setResumeStageErrors(prev => ({ ...prev, [id]: error }));
          setFeedback({ kind: "error", text: error });
        } else if (approvalRevision || data.code === "resume_release_required") {
          setResumeStageErrors(prev => ({ ...prev, [id]: error }));
        } else {
          setFeedback({ kind: "error", text: error });
        }
        if (data.code === "application_stage_changed" || data.code === "application_stage_conflict" || data.code === "resume_release_changed" || data.code === "resume_pdf_updating") {
          void refreshQueueInPlace();
        }
        return;
      }
      const updated = await res.json().catch(() => null);
      notifyAiApplyQueue();
      const returnedStage = readQueueStageResponse(updated);
      if (!returnedStage) {
        setFeedback({ kind: "error", text: "TalentOS accepted the update but returned no valid stage. The queue is refreshing. Check the recorded stage before another change." });
        void refreshQueueInPlace();
        return;
      }
      const returnedConflict = queueStagePresentation(returnedStage).conflict;
      const heldReason = updated?.muse_held_reason;
      setResumeStageErrors(prev => {
        if (heldReason) return { ...prev, [id]: `Not sent to Muse: ${heldReason}` };
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setItems((prev) => prev.map((item) => item.id === id ? {
        ...item,
        ae_stage: returnedStage.ae_stage as QueueItem["ae_stage"],
        effective_application_stage: returnedStage.effective_application_stage,
        resume_approval_required: false,
        status: updated?.status ?? item.status,
        applied_at: updated && Object.prototype.hasOwnProperty.call(updated, "applied_at") ? updated.applied_at : item.applied_at,
        completed_at: updated && Object.prototype.hasOwnProperty.call(updated, "completed_at") ? updated.completed_at : item.completed_at,
        ae_stage_updated_at: updated?.ae_stage_updated_at ?? item.ae_stage_updated_at,
        ae_stage_updated_by_name: updated?.ae_stage_updated_by_name ?? item.ae_stage_updated_by_name,
        ae_applied_at: updated?.ae_applied_at ?? item.ae_applied_at,
        ae_applied_by_name: updated?.ae_applied_by_name ?? item.ae_applied_by_name,
      } : item));
      const pageCount = updated?.resume_release?.pageCount;
      const pageNotice = pageCount > 1 ? ` The approved PDF has ${pageCount} pages.` : "";
      if (returnedConflict || heldReason) {
        const refusal = heldReason ? `Review saved. Not sent to Muse: ${heldReason} ` : "";
        setFeedback({ kind: "error", text: `${refusal}${queueStageSaveMessage(returnedStage)}${pageNotice}` });
      } else {
        setFeedback({
          kind: "success",
          aiTicket: updated?.ai_apply_handoff ? id : undefined,
          text: approvalRevision && updated?.resume_release && returnedStage.effective_application_stage === "applied"
            ? `Saved résumé approved and application marked applied.${pageNotice}`
            : `${queueStageSaveMessage(returnedStage)}${pageNotice}`,
        });
      }
      void refreshQueueInPlace();
    } catch (err: any) { setFeedback({ kind: "error", text: err.message || "Network error." }); }
    finally {
      setPendingStages(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  }

  async function requestReview(item: QueueItem) {
    setActionLoading(`${item.id}:review`);
    try {
      const res = await fetch(`/api/applications/${item.id}`, { method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ review_status: "pending", review_note: item.review_note ?? "Ready for review.", event_note: "Sent for review." }) });
      setActionLoading(null);
      if (!res.ok) { const d = await res.json().catch(() => ({})); setFeedback({ kind: "error", text: d.error || "Review request failed." }); return; }
      setFeedback({ kind: "success", text: "Sent for review." });
      load(page, false);
    } catch (err: any) { setActionLoading(null); setFeedback({ kind: "error", text: err.message }); }
  }

  async function startWorkflow(item: QueueItem) {
    setActionLoading(`${item.id}:workflow`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/applications/${item.id}/ai-workflow`, { method: "POST", credentials: "include" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        if (res.status === 409 && typeof d.workflowId === "string" && ["queued", "running", "waiting"].includes(d.status)) {
          setItems((rows) => rows.map((row) =>
            row.id === item.id && row.workflow_id === item.workflow_id && row.workflow_status === item.workflow_status
              ? { ...row, workflow_id: d.workflowId, workflow_status: d.status, workflow_stage: d.currentStage ?? null }
              : row
          ));
          return;
        }
        setFeedback({ kind: "error", text: d.error || "Workflow start failed." });
        return;
      }
      const data = await res.json();
      // Patch in place rather than reloading: seeds workflow_id/status
      // immediately so the row shows "Queued" right away, and so the
      // existing 6s active-workflows poller
      // picks this row up on its very next tick without a full refetch.
      patchItemLocally(item.id, {
        workflow_id: data.workflowId,
        workflow_status: "queued",
        workflow_stage: 0,
        resume_generation_status: "queued",
      });
      setFeedback({ kind: "success", text: `AI pipeline started: ${data.workflowId}` });
    } catch (err: any) { setFeedback({ kind: "error", text: err.message || "Network error" }); }
    finally { setActionLoading(null); }
  }

  // Restarts the full pipeline from stage 1 for an application that already
  // has a generated resume - a fresh run, not a continuation. See
  // regenerateAiWorkflowForApplication for why this hits a separate endpoint
  // instead of reusing startWorkflow's.
  async function regenerateWorkflow(item: QueueItem) {
    if (!confirm("Regenerate this resume? This restarts the full AI pipeline from scratch and replaces the current tailored resume.")) return;
    setActionLoading(`${item.id}:regenerate`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/applications/${item.id}/ai-workflow/regenerate`, { method: "POST", credentials: "include" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setFeedback({ kind: "error", text: d.error || "Regeneration failed." });
        return;
      }
      const data = await res.json();
      patchItemLocally(item.id, {
        workflow_id: data.workflowId,
        workflow_status: "queued",
        workflow_stage: 0,
        resume_generation_status: "queued",
      });
      // Regeneration can move a ticket out of the current filtered view.
      void refreshQueueInPlace();
      setFeedback({ kind: "success", text: `Regenerating from scratch: ${data.workflowId}` });
    } catch (err: any) { setFeedback({ kind: "error", text: err.message || "Network error" }); }
    finally { setActionLoading(null); }
  }

  function openWorkflowDetails(item: QueueItem) {
    if (!item.workflow_id) return;
    findingsTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFindingsItem(item);
  }


  async function uploadProof(item: QueueItem) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,.pdf";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setActionLoading(`${item.id}:proof`);
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/applications/${item.id}/proof`, { method: "POST", body: fd });
      setActionLoading(null);
      if (res.ok) { setFeedback({ kind: "success", text: "Proof uploaded." }); load(page, false); }
      else { setFeedback({ kind: "error", text: "Upload failed." }); }
    };
    input.click();
  }

  async function bulkStatus(status: "in_progress" | "applied") {
    if (status === "applied" && selectedItems.some(item => {
      const presentation = queueStagePresentation(item);
      return presentation.conflict || presentation.unknown;
    })) {
      setFeedback({ kind: "error", text: "A selected ticket needs its stage checked with a manager. Review its history before marking it applied." });
      return;
    }
    setFeedback(null);
    try {
      const res = await fetch("/api/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PATCH",
          table: "applications",
          ids: Array.from(selectedItems).map(i => i.id),
          updateData: status === "applied" ? { ae_stage: "applied" } : { status, completed_at: null },
        })
      });
      const data = await res.json().catch(() => ({}));
      const failures: { id: string; error: string; code?: string }[] = Array.isArray(data.failures) ? data.failures : [];
      const approvalFailures = failures.filter(row => row.code === "resume_release_required");
      if (approvalFailures.length) {
        setResumeStageErrors(prev => ({ ...prev, ...Object.fromEntries(approvalFailures.map(row => [row.id, row.error])) }));
      }
      const failure = approvalFailures[0] ?? failures[0];
      if (!res.ok && res.status !== 207) {
        setFeedback({ kind: "error", text: failure?.error || data.error || "Bulk update failed." });
        return;
      }
      if (data.failed) {
        setFeedback({ kind: "error", text: `${data.updated} updated. ${data.failed} failed. ${failure?.error ?? ""}`.trim() });
      } else {
        setFeedback({ kind: "success", text: `${data.updated} applications updated.` });
      }
      const updatedIds: string[] = Array.isArray(data.updatedIds) ? data.updatedIds : [];
      setSelected(previous => {
        const next = new Set(previous);
        for (const id of updatedIds) next.delete(id);
        return next;
      });
      load(page, false);
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Network error." });
    }
  }

  async function bulkReassign() {
    if (!bulkOwnerId) return;
    const owner = users.find(u => u.user_id === bulkOwnerId);
    try {
      const res = await fetch("/api/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PATCH",
          table: "applications",
          ids: Array.from(selectedItems).map(i => i.id),
          updateData: { assigned_to_user_id: bulkOwnerId, assigned_to: owner?.display_name || owner?.email || null }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 207) {
        setFeedback({ kind: "error", text: data.error || "Reassignment failed." });
        return;
      }
      setBulkOwnerId("");
      setFeedback({ kind: data.failed ? "error" : "success", text: data.failed ? `${data.updated} reassigned; ${data.failed} failed.` : `${data.updated} applications reassigned to ${owner?.display_name || owner?.email || "the selected owner"}.` });
      setSelected(new Set());
      load(page, false);
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Network error." });
    }
  }

  async function bulkDelete() {
    if (!isManager || selected.size === 0) return;
    if (!confirm(`Permanently delete ${selected.size} selected application logs?`)) return;
    const res = await fetch("/api/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "DELETE", table: "applications", ids: Array.from(selected) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 207) { setFeedback({ kind: "error", text: data.error || "Bulk delete failed." }); return; }
    // The route reports exactly which ids succeeded (updatedIds) - remove
    // precisely those in place, in place, even on a partial failure, rather
    // than a full reload that would also reshuffle every other row.
    const succeededIds: string[] = Array.isArray(data.updatedIds) ? data.updatedIds : [];
    removeItemsLocally(succeededIds);
    setSelected((prev) => { const next = new Set(prev); for (const id of succeededIds) next.delete(id); return next; });
    setFeedback({ kind: data.failed ? "error" : "success", text: data.failed ? `${data.updated} deleted; ${data.failed} failed.` : `${data.updated} applications deleted.` });
  }

  // Gates the "Retry selected" button: only enabled when every currently
  // checked row has a failed workflow, so a mixed or all-healthy selection
  // can never trigger a bulk retry by mistake.
  const allSelectedAreFailed = selected.size > 0 && selectedItems.every(i => i.workflow_status === "failed");

  // Retries every selected ticket's failed workflow via the same
  // retryWorkflow() the single-ticket "Retry" action and the admin
  // retry-failed-since job use - resumes from the current stage, keeps
  // existing progress/artifacts, no full restart (that's what "Regenerate"
  // is for). Gated by allSelectedAreFailed above, but re-filtered here too
  // in case the selection changed between render and click.
  async function bulkRetrySelected() {
    const targets = selectedItems.filter(i => i.workflow_status === "failed" && i.workflow_id);
    if (targets.length === 0) return;
    if (!confirm(`Retry ${targets.length} failed workflow${targets.length > 1 ? "s" : ""}? Each resumes from where it stopped - existing progress and artifacts are kept.`)) return;
    setActionLoading("bulk:retry");
    setFeedback(null);
    try {
      const res = await fetch("/api/application-queue/bulk-retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowIds: targets.map(i => i.workflow_id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setFeedback({ kind: "error", text: data.error || "Bulk retry failed." }); return; }
      for (const item of targets) {
        patchItemLocally(item.id, { workflow_status: "queued" });
      }
      setSelected(new Set());
      void refreshQueueInPlace();
      const retried = typeof data.retried === "number" ? data.retried : targets.length;
      setFeedback({ kind: "success", text: `${retried} workflow${retried === 1 ? "" : "s"} requeued for retry.` });
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Bulk retry failed." });
    } finally {
      setActionLoading(null);
    }
  }

  // "Transfer to candidate" - moves every selected ticket to a different
  // candidate. Sequential (not Promise.all) so the per-ticket success/failure
  // feedback stays trustworthy under partial failure - the explicit "without
  // any kind of error or misinformation" requirement this feature was built
  // for. Each successful transfer replaces that row in place (same table
  // position) with the new application's identity and a freshly-started AI
  // pipeline, matching /api/applications/[id]/transfer-candidate's contract.
  async function bulkTransferCandidate() {
    if (!transferTarget || selected.size === 0 || transferBusy) return;
    const target = transferTarget;
    if (!confirm(`Transfer ${selected.size} selected application${selected.size > 1 ? "s" : ""} to ${target.name}? Each ticket's current tailored resume and AI workflow will be replaced by a fresh pipeline run for ${target.name}.`)) return;
    setTransferBusy(true);
    setFeedback(null);
    const targets = selectedItems;
    let succeeded = 0;
    let failed = 0;
    const failMessages: string[] = [];
    for (const item of targets) {
      try {
        const res = await fetchWithSignature(`/api/applications/${item.id}/transfer-candidate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ candidateId: target.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failed++;
          failMessages.push(`${item.candidates?.name ?? item.id}: ${data.error || `HTTP ${res.status}`}`);
          continue;
        }
        succeeded++;
        const app = data.application;
        patchItemLocally(item.id, {
          id: app.id,
          candidates: app.candidates,
          status: app.status,
          ae_stage: app.ae_stage,
          workflow_id: null,
          workflow_status: app.workflowStarted ? "queued" : null,
          workflow_stage: app.workflowStarted ? 0 : null,
          workflow_score: null,
          hiring_panel_ats_score: null,
          hiring_panel_recruiter_score: null,
          hiring_panel_role_fit_score: null,
          hiring_panel_truth_score: null,
          average_score: null,
          one_page_fit_score: null,
          page_fit_metrics: null,
          workflow_resume_version_id: null,
          workflow_resume_title: null,
          base_resume_id: null,
          resume_generation_status: app.workflowStarted ? "queued" : null,
        });
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        if (!app.workflowStarted && app.workflowReason) {
          failMessages.push(`${target.name}: ticket created but AI pipeline did not start (${app.workflowReason}).`);
        }
      } catch (err: any) {
        failed++;
        failMessages.push(`${item.candidates?.name ?? item.id}: ${err.message || "Network error"}`);
      }
    }
    setTransferBusy(false);
    setTransferTarget(null);
    setTransferQuery("");
    setTransferResults([]);
    setTransferOpen(false);
    if (failed === 0) {
      setFeedback({ kind: "success", text: `${succeeded} application${succeeded > 1 ? "s" : ""} transferred to ${target.name}.` });
    } else {
      setFeedback({ kind: "error", text: `${succeeded} transferred, ${failed} issue${failed > 1 ? "s" : ""}: ${failMessages.join(" | ")}` });
    }
  }

  async function removeTicket(item: QueueItem) {
    if (!confirm(`Remove ${item.candidates?.name ?? "this ticket"}?`)) return;
    setActionLoading(`${item.id}:remove`);
    try {
      const res = await fetch(`/api/applications/${item.id}`, { method: "DELETE" });
      if (res.ok) {
        removeItemsLocally([item.id]);
        setFeedback({ kind: "success", text: "Removed." });
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ kind: "error", text: d.error || "Remove failed." });
      }
    } finally {
      setActionLoading(null);
    }
  }

  function openFaloodDropdown(item: QueueItem) {
    if (!item.candidates) return;
    setFaloodOpen(item.id);
    if (!faloodResumes[item.candidates.id]) {
      fetch(`/api/base-resumes?candidateId=${item.candidates.id}`, { cache: "no-store" })
        .then(r => r.ok ? r.json() : [])
        .then(d => setFaloodResumes(p => ({ ...p, [item.candidates!.id]: d ?? [] })))
        .catch(() => {});
    }
  }

  async function buildBaseResume(item: QueueItem) {
    if (!item.candidates) return;
    setActionLoading(`${item.id}:build_base`);
    try {
      const res = await fetch("/api/base-resumes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ candidateId: item.candidates.id, name: "Base Resume", targetIndustry: item.jobs?.job_category || "", targetRoles: item.jobs?.title ? [item.jobs.title] : [], startingSource: "blank" }) });
      if (res.ok) {
        const d = await res.json();
        setFaloodResumes(p => ({ ...p, [item.candidates!.id]: [...(p[item.candidates!.id] ?? []), d] }));
        setFeedback({ kind: "success", text: "Base resume created. Opening Studio…" });
        openFaloodStudio("base_resume", d.id);
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ kind: "error", text: d.error || "Build failed." });
      }
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Network error." });
    } finally {
      setActionLoading(null);
      setFaloodOpen(null);
    }
  }

  function workflowStageLabel(stage: number | null | undefined): string {
    if (stage === null || stage === undefined) return "-";
    return WORKFLOW_LABELS[stage] || `Stage ${stage}`;
  }

  function dueClass(date: string | null) {
    if (!date) return "";
    if (date < today) return "overdue";
    if (date === today) return "today";
    return "";
  }

  const statTabs: { key: TabView; label: string; count: number }[] = [
    { key: "all", label: "All tickets", count: stats.all },
    { key: "mine", label: "Mine", count: stats.mine },
    { key: "ae_review", label: "AE Review pending", count: stats.pendingAeReview },
    { key: "with_muse", label: "With Muse", count: stats.withMuse },
    { key: "with_ae", label: AE_QUEUE_LABEL, count: stats.withAes },
    { key: "workflow", label: "AI Pipeline", count: stats.aiPipeline },
    { key: "failed", label: "Failed", count: stats.failed },
  ];

  return (
    <div className="app-queue-page">
      <div className="page-header">
        <div>
          <h1>Application Queue</h1>
          <div className="page-kicker">Assigned tickets, AI agent pipeline, and review gates.</div>
        </div>
        <div className="header-actions">
          <Link href="/ae-assist" className="btn-outline">AE assist desk</Link>
          <button className="btn-outline" onClick={() => load(page)} disabled={loading}>
            {loading ? "⟳" : "⟳ Refresh"}
          </button>
        </div>
      </div>

      {registeredWorkers && <LinkedInWorkerSetup workers={registeredWorkers} reveal={setupRequested}
        onWorkersChanged={() => setWorkerListVersion(version => version + 1)} />}
      {setupRequested && me && !registeredWorkers && (!workerManager || setupLoaded) && (
        <p id="worker-setup" className="card" role="status">{workerManager
          ? "Worker setup is unavailable. Check that the dedicated worker queue is enabled and reload."
          : "An admin or manager can register or check the worker PC in LinkedIn worker setup."}</p>
      )}

      {feedback && (
        <div className={`alert ${feedback.kind === "error" ? "alert-error" : "alert-success"}`} style={{ marginBottom: 12 }}>
          {feedback.text}
          {feedback.aiTicket && <> <Link href={`/ai-apply-queue?tab=all-activity&applicationId=${encodeURIComponent(feedback.aiTicket)}`}>View AI Apply status</Link></>}
          <button className="alert-close" onClick={() => setFeedback(null)}>×</button>
        </div>
      )}

      {ticketId !== undefined ? <div className="header-actions" style={{ margin: "1rem 0" }}>
        <strong>Linked application ticket</strong>
        <Link href="/application-queue" className="btn-outline btn-sm">Show all tickets</Link>
      </div> : <><div className="page-kicker" style={{ marginBottom: 8 }}>
        Counts reflect the filters below. {activityWindow ? `${activityWindow.label} by ${activityEvent}` : "Any time"}{hasOtherActiveFilters ? ", with additional filters applied" : ""}.
      </div>

      <div className="stats-strip">
        {statTabs.map(t => (
          <button key={t.key} className={`stat-button ${viewFilter === t.key ? "active" : ""}`} onClick={() => setViewFilter(t.key)}>
            <span className="stat-label">{t.label}</span>
            <span className="stat-value">{statsLoaded ? t.count : "—"}</span>
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <div className="filter-group">
          <div className="filter-field">
            <span className="filter-label">🔍 Search</span>
            <input className="input" placeholder="Name, job, company, location, or ID (C#10057, A#17395, J#19767)..." value={searchInput} onChange={e => setSearchInput(e.target.value)} />
          </div>
          <div className="filter-field">
            <span className="filter-label">Candidate</span>
            <select className="input" value={candidateFilter} onChange={e => setCandidateFilter(e.target.value)} aria-label="Filter by candidate">
              <option value="">All candidates</option>
              {filterCandidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Stage</span>
            <select className="input" value={stageFilter} onChange={e => setStageFilter(e.target.value)} aria-label="Filter by application stage">
              <option value="">All stages</option>
              {Object.entries(STAGE_FILTER_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label.replace(/^[^ ]+ /, "")}</option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Fit score</span>
            <select
              className="input"
              value={fitScoreFilter}
              onChange={e => setFitScoreFilter(e.target.value)}
              aria-label="Filter by qualification fit score"
              title="For provisional fit ranges, bands use the displayed conservative lower-bound score."
            >
              <option value="">All fit scores</option>
              <option value="8_10">8.0–10.0</option>
              <option value="6_8">6.0–&lt;8.0</option>
              <option value="4_6">4.0–&lt;6.0</option>
              <option value="0_4">0.0–&lt;4.0</option>
              <option value="no_score">No numeric score</option>
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Owner</span>
            <select className="input" value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)} aria-label="Filter by owner">
              <option value="">All owners</option>
              {users.map(u => <option key={u.user_id} value={u.user_id}>{u.display_name || u.email}</option>)}
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Priority</span>
            <select className="input" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} aria-label="Filter by priority">
              <option value="">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Review</span>
            <select className="input" value={reviewFilter} onChange={e => setReviewFilter(e.target.value)} aria-label="Filter by review status">
              <option value="">All review</option>
              <option value="not_required">No review</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="changes_requested">Changes requested</option>
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Resume QC</span>
            <select className="input" value={qcStatusFilter} onChange={e => setQcStatusFilter(e.target.value)} aria-label="Filter by resume QC status">
              <option value="">All QC states</option>
              <option value="not_checked">Not checked</option>
              <option value="qualified">Qualified</option>
              <option value="doubt">Doubt</option>
              <option value="unqualified">Unqualified</option>
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Work Mode</span>
            <select className="input" value={workModeFilter} onChange={e => setWorkModeFilter(e.target.value)} aria-label="Filter by work mode">
              <option value="">All modes</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">Onsite</option>
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Listing or destination platform</span>
            <select className="input" value={platformFilter} onChange={e => setPlatformFilter(e.target.value)} aria-label="Filter by listing or destination platform">
              <option value="">All platforms</option>
              <option value="__unknown__">Platform unknown (legacy rows)</option>
              {JOB_PLATFORM_REGISTRY.map(platform => <option key={platform.key} value={platform.key}>{platform.label}</option>)}
            </select>
          </div>
          {applicationRoutesEnabled && <>
            <div className="filter-field">
              <span className="filter-label">Application route</span>
              <select className="input" value={routeStatusFilter} onChange={e => setRouteStatusFilter(e.target.value)} aria-label="Filter by application route">
                <option value="">All application routes</option>
                <option value="verified">Verified route</option>
                <option value="unresolved">Route unresolved</option>
                <option value="review">Route under review</option>
                <option value="stale">Route stale</option>
                <option value="closed">Application closed</option>
                <option value="unknown">No route recorded</option>
              </select>
            </div>
            <div className="filter-field">
              <span className="filter-label">Verified destination</span>
              <select className="input" value={destinationPlatformFilter} onChange={e => setDestinationPlatformFilter(e.target.value)} aria-label="Filter by verified destination platform">
                <option value="">All destinations</option>
                <option value="__unknown__">Destination unknown</option>
                {JOB_PLATFORM_REGISTRY.map(platform => <option key={platform.key} value={platform.key}>{platform.label}</option>)}
              </select>
            </div>
          </>}
          <div className="filter-field">
            <span className="filter-label">Activity</span>
            <select className="input" value={timeWindow} onChange={e => setTimeWindow(e.target.value)} aria-label="Filter by activity" title={`Activity uses ${activityEvent}.`}>
              <option value="">Any time</option>
              {QUEUE_ACTIVITY_WINDOWS.map((window) => <option key={window.value} value={window.value}>{window.label}</option>)}
            </select>
          </div>
          <div className="filter-field">
            <span className="filter-label">Sort</span>
            <select
              className="input"
              value={sort}
              onChange={e => {
                setSort(parseQueueSort(e.target.value));
                setSortDirection("desc");
              }}
              aria-label="Sort application queue"
            >
              <option value={DEFAULT_QUEUE_SORT}>AE review pending (newest first)</option>
              <option value="ae_review_pending">AE review pending (oldest first)</option>
              <option value="due">Due date</option>
              <option value="final_score">Final QA score</option>
              <option value="average_score">Average of all scores</option>
            </select>
          </div>
          {(sort === "final_score" || sort === "average_score") && (
            <button
              className="btn-compact"
              onClick={() => setSortDirection((d) => d === "desc" ? "asc" : "desc")}
              title="Change score ordering"
            >
              {sortDirection === "desc" ? "High → low" : "Low → high"}
            </button>
          )}
          <button
            className="btn-outline btn-sm"
            onClick={clearFilters}
            disabled={!hasActiveFilters}
            title="Clear all filters"
          >
            ✕ Clear filters
          </button>
        </div>
        <span className="text-muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{items.length} / {total}</span>
      </div></>}

      {selected.size > 0 && (
        <div className="bulk-bar">
          <span className="bulk-count">{selected.size} selected</span>
          <div className="bulk-actions">
            <button className="btn-compact" onClick={() => bulkStatus("in_progress")}>Start</button>
            <button className="btn-primary btn-compact" onClick={() => bulkStatus("applied")}>Mark applied</button>
            <select className="input" value={bulkOwnerId} onChange={e => setBulkOwnerId(e.target.value)} style={{ width: 200 }}>
              <option value="">Reassign to...</option>
              {assignmentOwners.map(u => (
                <option key={u.user_id} value={u.user_id}>{u.display_name || u.email} ({u.role.replaceAll("_", " ")})</option>
              ))}
            </select>
            <button className="btn-compact" onClick={bulkReassign} disabled={!bulkOwnerId}>Go</button>
            <div style={{ position: "relative", width: 220 }}>
              <input
                className="input"
                style={{ width: "100%" }}
                placeholder="Transfer to candidate..."
                value={transferTarget ? transferTarget.name : transferQuery}
                onChange={(e) => {
                  setTransferTarget(null);
                  setTransferQuery(e.target.value);
                  setTransferOpen(true);
                }}
                onFocus={() => setTransferOpen(true)}
                onBlur={() => setTimeout(() => setTransferOpen(false), 150)}
              />
              {transferOpen && !transferTarget && transferQuery.trim() && (
                <div
                  className="dropdown-menu"
                  style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, maxHeight: 220, overflowY: "auto" }}
                >
                  {transferResults.length === 0 ? (
                    <div className="dropdown-header" style={{ padding: "8px 12px" }}>No matching candidates.</div>
                  ) : (
                    transferResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="dropdown-item"
                        onMouseDown={(e) => { e.preventDefault(); setTransferTarget({ id: c.id, name: c.name }); setTransferOpen(false); }}
                      >
                        {c.name}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            <button className="btn-compact" onClick={bulkTransferCandidate} disabled={!transferTarget || transferBusy}>
              {transferBusy ? "Transferring…" : "Transfer"}
            </button>
            <button
              className="btn-compact"
              onClick={bulkRetrySelected}
              disabled={!allSelectedAreFailed || actionLoading === "bulk:retry"}
              title={allSelectedAreFailed ? "Retry the selected failed workflows" : "Select only failed rows to enable retry"}
            >
              {actionLoading === "bulk:retry" ? "⟳ Retrying..." : "↻ Retry selected"}
            </button>
            {isManager && <button className="btn-compact" onClick={bulkDelete} style={{ borderColor: "#ef4444", color: "#fca5a5" }}>Delete selected</button>}
          </div>
        </div>
      )}

      {renderPagination({ marginTop: 0, marginBottom: 16 })}

      {loading ? (
        <div className="loading-panel" style={{ padding: "40px 0", textAlign: "center", color: "var(--ink-soft)" }}>Loading...</div>
      ) : total === 0 ? (
        <div className="empty-state" style={{ padding: "40px 0", textAlign: "center", color: "var(--ink-soft)" }}>{ticketId !== undefined
          ? "This ticket is unavailable in the Application Queue. It may have moved since the alert was created."
          : "No application tickets found."}</div>
      ) : (
        <div className="table-shell">
          <table
            className="table table-compact"
            style={{
              tableLayout: "fixed",
              width: "100%",
              minWidth: COLUMN_ORDER.reduce(
                (total, id) => total + (columnWidths[id] ?? DEFAULT_COLUMN_WIDTHS[id]),
                0,
              ),
            }}
          >
            <colgroup>
              {COLUMN_ORDER.map((id) => (
                <col key={id} style={{ width: columnWidths[id] ?? DEFAULT_COLUMN_WIDTHS[id] }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {[
                  { id: "checkbox", label: <input type="checkbox" style={{ width: "auto" }} checked={items.length > 0 && selected.size === items.length} onChange={toggleAll} /> },
                  { id: "candidate", label: "Candidate" },
                  { id: "job", label: "Job" },
                  { id: "aiPipeline", label: "AI Pipeline" },
                  { id: "score", label: "Scores" },
                  { id: "resumeQc", label: "Resume QC" },
                  { id: "stage", label: "Stage" },
                  { id: "owner", label: "Owner" },
                  { id: "due", label: "Due" },
                  { id: "ticketJobIds", label: "Ticket / Job" },
                  { id: "resumeIds", label: "Resume IDs" },
                  { id: "actions", label: "Actions" },
                ].map((col) => (
                  <th key={col.id} style={{ position: "relative", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {col.label}
                    <ColumnResizeHandle columnId={col.id} currentWidth={columnWidths[col.id] ?? DEFAULT_COLUMN_WIDTHS[col.id]} onResize={resizeColumn} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id} className={item.jobs?.eligibility_restricted ? "row-restricted" : undefined}>
                  <td><input type="checkbox" style={{ width: "auto" }} checked={selected.has(item.id)} onChange={() => toggleOne(item.id)} /></td>
                  
                  <td className="cell-main">
                    {item.candidates ? (
                      <>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          {item.candidates.avatar_url ? (
                            <img className="avatar-circle" src={item.candidates.avatar_url} alt={item.candidates.name} />
                          ) : (
                            <span className="avatar-circle">{initials(item.candidates.name)}</span>
                          )}
                          <Link className="row-link" href={`/candidates/${item.candidates.id}`}>{item.candidates.name}</Link>
                        </div>
                        {(item.candidates.candidate_number != null || item.app_number != null) && (
                          <div className="ref-chip-row">
                            {item.candidates.candidate_number != null && (
                              <span className="ref-chip ref-chip-candidate" title={`Candidate number ${item.candidates.candidate_number}`}>C#{item.candidates.candidate_number}</span>
                            )}
                            {item.app_number != null && (
                              <span className="ref-chip" title={`Application number ${item.app_number}`}>A#{item.app_number}</span>
                            )}
                          </div>
                        )}
                        <div className="text-muted" style={{ fontSize: 12 }}>{item.candidates.email || item.candidates.phone || ""}</div>
                        <div style={{ display: "flex", gap: 8, fontSize: 12 }}>
                          {item.candidates.resume_url && <a href={item.candidates.resume_url} target="_blank" rel="noreferrer">Uploaded Resume</a>}
                        </div>
                      </>
                    ) : <span className="text-muted">—</span>}
                  </td>

                  <td className="cell-main">
                    {item.jobs ? (
                      <>
                        <Link className="row-link" href={`/jobs/${item.jobs.id}`}>{item.jobs.title}</Link>
                        {item.jobs.job_number != null && (
                          <div className="ref-chip-row">
                            <span className="ref-chip ref-chip-job" title={`Job number ${item.jobs.job_number}`}>J#{item.jobs.job_number}</span>
                          </div>
                        )}
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          {item.jobs.company || "—"} {item.jobs.location ? `• ${item.jobs.location}` : ""}
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
                          <EasyApplyBadge check={item.jobs.easy_apply} />
                          <JobPlatformBadge job={item.jobs} compact />
                          {item.jobs.job_category && <span className="badge badge-info cell-category-badge">{item.jobs.job_category}</span>}
                          {item.jobs.eligibility_restricted && (
                            <span
                              className="badge badge-restricted"
                              style={{ fontSize: 11 }}
                              title={formatEligibilityRestrictionLabel(item.jobs) + (item.jobs.eligibility_restriction_evidence ? " — " + item.jobs.eligibility_restriction_evidence : "")}
                            >
                              <ShieldAlert size={11} style={{ marginRight: 3, verticalAlign: "text-bottom" }} />
                              Restricted
                            </span>
                          )}
                          <JobPostingLinks job={item.jobs} compact preferApply />
                        </div>
                      </>
                    ) : <span className="text-muted">Ad-hoc</span>}
                  </td>

                  <td>
                    <PipelineActions item={item} actionLoading={actionLoading}
                      pageFitMetrics={item.page_fit_metrics?.pageUtilizations?.length
                        ? item.page_fit_metrics
                        : legacyPageFit[item.id]?.target.key === legacyPageFitKey(item) ? legacyPageFit[item.id].metrics : null}
                      onStartWorkflow={startWorkflow}
                      onRegenerate={regenerateWorkflow}
                      onFetchDetails={openWorkflowDetails}
                      onRetryArchive={isManager ? async (exportId: string) => {
                        setActionLoading(`${item.id}:retry-archive`);
                        try {
                          const response = await fetch(`/api/applications/${item.id}/resume-exports/${exportId}/retry-archive`, { method: "POST" });
                          if (!response.ok) {
                            const data = await response.json().catch(() => ({}));
                            throw new Error(data.error || "Could not retry the SharePoint copy.");
                          }
                          patchItemLocally(item.id, { approved_resume_archive_state: "pending" });
                        } catch (error) {
                          setFeedback({ kind: "error", text: error instanceof Error ? error.message : "Could not retry the SharePoint copy." });
                        } finally {
                          setActionLoading(null);
                        }
                      } : undefined}
                      onReview={async (wfId: string, action: string) => {
                        setActionLoading(`${item.id}:${action}`);
                        try {
                          const res = await fetch(`/api/application-ai-workflows/${wfId}/review`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action }),
                          });
                          if (!res.ok) {
                            const d = await res.json().catch(() => ({}));
                            alert(d.error || `${action} failed`);
                            return;
                          }
                          // Patch in place, mirroring exactly what the route
                          // just wrote server-side for each action - no reload.
                          if (action === "approve") {
                            patchItemLocally(item.id, { workflow_status: "queued", workflow_stage: 2, resume_generation_status: "resume_review" });
                          } else if (action === "reject") {
                            patchItemLocally(item.id, { workflow_status: "failed", resume_generation_status: "failed" });
                          } else if (action === "reject_and_restart") {
                            patchItemLocally(item.id, { workflow_status: "queued", workflow_stage: 0, resume_generation_status: "queued" });
                          }
                        } catch (err: any) { alert(err.message); }
                        finally { setActionLoading(null); }
                      }}
                      workflowStageLabel={workflowStageLabel}
                    />
                  </td>

                  <td className="queue-score-column">
                    <QueueScoreCell item={item} />
                  </td>

                  <td>
                    <div style={{ display: "grid", gap: 6, justifyItems: "start" }}>
                      {item.resume_qc_status ? (
                        <span
                          className="badge"
                          title={item.resume_qc_changed_at ? `Last changed by ${item.resume_qc_changed_by_name || "staff"} on ${new Date(item.resume_qc_changed_at).toLocaleString()}` : undefined}
                          style={{ background: RESUME_QC_STYLES[item.resume_qc_status].background, border: `1px solid ${RESUME_QC_STYLES[item.resume_qc_status].border}`, color: RESUME_QC_STYLES[item.resume_qc_status].color }}
                        >{RESUME_QC_STYLES[item.resume_qc_status].label}</span>
                      ) : <span className="badge" style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--muted)" }}>Not checked</span>}
                      {item.resume_qc_changed_at && (
                        <span className="text-muted" style={{ fontSize: 10, lineHeight: 1.3 }}>
                          {item.resume_qc_changed_by_name ? `${item.resume_qc_changed_by_name} · ` : ""}{new Date(item.resume_qc_changed_at).toLocaleDateString()}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn-compact btn-sm"
                        onClick={() => setResumeQcItem(item)}
                        title={isAdmin && item.resume_qc_eligible ? "Set QC status, review notes, and activity" : "View QC notes and activity"}
                      >{isAdmin && item.resume_qc_eligible ? "🛡 Manage QC" : item.resume_qc_has_notes ? "📝 Notes" : "📝 QC details"}</button>
                    </div>
                  </td>

                  <td>
                    <QueueStageControl
                      item={item}
                      pending={Boolean(pendingStages[item.id])}
                      onChange={(stage, trigger) => {
                        approvalTrigger.current = trigger;
                        void changeAeStage(item.id, stage);
                      }}
                      title={item.ae_stage_updated_by_name ? `Last moved by ${item.ae_stage_updated_by_name}${item.ae_stage_updated_at ? " on " + new Date(item.ae_stage_updated_at).toLocaleString() : ""}` : undefined}
                    />
                    {isAeQueueStage(item.effective_application_stage ?? item.ae_stage) && !item.applied_at && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                        {/* Easy Apply already has its own badge beside the job. */}
                        {aeQueueTags({ museStuck: item.ae_muse_stuck, waitingForWorker: item.ae_waiting_worker })
                          .map(tag => <span key={tag} className="badge badge-info">{tag}</span>)}
                      </div>
                    )}
                    {item.ae_muse_stuck && !item.ae_waiting_worker &&
                      (item.effective_application_stage ?? item.ae_stage) === "grunter_apply" &&
                      <div className="queue-stage-meta">Worker handoff needs attention. <Link href={`/ai-apply-queue/ae?tab=muse-stuck&candidateId=${encodeURIComponent(item.candidates?.id ?? "")}`}>See the reason in AE Queue</Link>.</div>}
                    {pendingStages[item.id] && (
                      <div className="queue-stage-meta" role="status">
                        {pendingStages[item.id] === "ready_for_application" ||
                          (pendingStages[item.id] === "ready_for_muse" && item.ae_stage === "ready_for_review") ||
                          (pendingStages[item.id] === "applied" && item.resume_approval_required)
                          ? "Checking and archiving the Studio PDF…"
                          : "Saving stage…"}
                      </div>
                    )}
                    {!(item.pdf_refresh_state === "pending" || item.pdf_refresh_state === "blocked") &&
                      (item.resume_approval_required || resumeStageErrors[item.id]) && (
                      <div className="queue-stage-meta">
                        {resumeStageErrors[item.id]
                          ? <div role="alert">{resumeStageErrors[item.id]}</div>
                          : <div>Review the saved résumé in Studio. AE Applied will ask for confirmation.</div>}
                      </div>
                    )}
                    {(item.effective_application_stage ?? item.ae_stage) === "ready_for_review" && item.ae_review_pending_since && (
                      <div className="queue-stage-meta">Pending since {new Date(item.ae_review_pending_since).toLocaleString()}</div>
                    )}
                    {item.ae_stage_updated_at && (
                      <div className="queue-stage-meta queue-stage-meta-changed">
                        Last changed {item.ae_stage_updated_by_name ? `by ${item.ae_stage_updated_by_name} ` : ""}on {new Date(item.ae_stage_updated_at).toLocaleString()}
                      </div>
                    )}
                    {item.ae_reviewed_by_name && (
                      <div className="queue-stage-meta queue-stage-meta-reviewed" title={item.ae_reviewed_at ? new Date(item.ae_reviewed_at).toLocaleString() : undefined}>
                        Reviewed by {item.ae_reviewed_by_name}
                      </div>
                    )}
                    {item.ai_apply && <div className="queue-stage-meta">
                      <RunBadge status={item.ai_apply.status} reason={item.ai_apply.reason} />
                      {item.ai_apply.reason === "manual_takeover" ? <>
                        <div>Taken over by {item.ai_apply.requestedByName || "a staff member"} on <RunTime value={item.ai_apply.createdAt} /></div>
                        {item.ai_apply.routingEventId && <Link href={aiApplyRunHref(item.ai_apply.routingEventId)}>View takeover record</Link>}
                      </> : item.ai_apply.reason && <div>{aiApplyActivityReason(item.ai_apply)}</div>}
                    </div>}
                    {item.ae_applied_by_name && (
                      <div className="queue-stage-meta queue-stage-meta-applied" title={item.ae_applied_at ? new Date(item.ae_applied_at).toLocaleString() : undefined}>
                        Applied by {item.ae_applied_by_name}
                      </div>
                    )}
                  </td>

                  <td>
                    <div style={{ fontWeight: 500, fontSize: 13 }}>{ownerLabel(item)}</div>
                    {item.assigned_by && <div className="text-muted" style={{ fontSize: 12 }}>by {item.assigned_by}</div>}
                  </td>

                  <td className={item.assignment_due_at ? dueClass(item.assignment_due_at) : "text-muted"} style={{ fontSize: 13 }}>
                    {item.assignment_due_at ? new Date(item.assignment_due_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—"}
                  </td>

                  <td>
                    <CopyableId label="Ticket" value={item.id} />
                    <CopyableId label="Job" value={item.jobs?.id ?? null} />
                  </td>
                  <td>
                    <CopyableId label="Base" value={item.base_resume_id ?? null} />
                    <CopyableId label="Tailored" value={item.workflow_resume_version_id ?? null} />
                  </td>

                  <td>
                    <div className="action-group" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {!queueStagePresentation(item).conflict && !queueStagePresentation(item).unknown && <QueueBrowserActions item={item} aiEnabled={aiApplyEnabled} workers={registeredWorkers} allowReprint={workerManager}
                        onHandoffChange={message => { void refreshQueueInPlace(); if (message) setFeedback({kind:"success", text:message}); }}
                        onReconciled={() => { void refreshQueueInPlace(); setFeedback({ kind: "success", text: "AE Applied recorded from the verified receipt." }); }}
                        onQueued={() => {
                          void refreshQueueInPlace();
                          setFeedback({ kind: "success", text: "Request recorded. Check the AI Auto Apply Queue for the outcome." });
                        }} />}
                      {(item.jobs?.source_url || item.id) && (
                        <button
                          className="btn-compact btn-sm"
                          onClick={() => openCopilotForApplication(item)}
                          title="Open the ATS page with this application linked to TalentOS Copilot"
                          style={{ background: "rgba(16,185,129,0.12)", borderColor: "rgba(16,185,129,0.35)", color: "#10b981" }}
                        >
                          🧠 Copilot
                        </button>
                      )}
                      <div className="dropdown-wrapper">
                        <button className="btn-compact btn-outline btn-sm" onClick={() => faloodOpen === item.id ? setFaloodOpen(null) : openFaloodDropdown(item)} disabled={!item.candidates}>
                          🎨 Studio ▾
                        </button>
                        {faloodOpen === item.id && item.candidates && (
                          <div className="dropdown-menu">
                            <div className="dropdown-header">Base resumes for {item.candidates.name}</div>
                            {(faloodResumes[item.candidates.id] ?? []).length === 0 ? (
                              <button className="dropdown-item" onClick={() => buildBaseResume(item)} disabled={actionLoading === `${item.id}:build_base`}>
                                {actionLoading === `${item.id}:build_base` ? "Building..." : "+ Build base resume"}
                              </button>
                            ) : (
                              (faloodResumes[item.candidates.id] ?? []).map((br: any) => (
                                <button key={br.id} className="dropdown-item" onClick={() => { openFaloodStudio("base_resume", br.id); setFaloodOpen(null); }}>
                                  {br.name || "Untitled"}
                                </button>
                              ))
                            )}
                            <div className="dropdown-divider" />
                            <button className="dropdown-item muted" onClick={() => { startApplication(item.id); setFaloodOpen(null); }} disabled={!item.assigned_to_user_id}>
                              {item.assigned_to_user_id ? "Mark in progress only" : "Assign owner first"}
                            </button>
                          </div>
                        )}
                      </div>

                      <button className="btn-compact btn-sm" onClick={() => requestReview(item)} disabled={actionLoading === `${item.id}:review` || item.workflow_status === "failed" || !item.base_resume_id || !item.workflow_resume_version_id} title={item.workflow_status === "failed" ? "Workflow failed" : (!item.base_resume_id || !item.workflow_resume_version_id ? "Missing artifacts" : "")}>
                        {actionLoading === `${item.id}:review` ? "⟳" : "🔍 Review"}
                      </button>

                      <button className="btn-compact btn-sm" onClick={() => uploadProof(item)} disabled={actionLoading === `${item.id}:proof` || item.workflow_status === "failed" || !item.base_resume_id || !item.workflow_resume_version_id}>
                        {actionLoading === `${item.id}:proof` ? "⟳" : "📎 Proof"}
                      </button>

                      {isManager && (
                        <>
                          <button className="btn-compact btn-sm" onClick={() => setEditing(item)}>✏️</button>
                          <button className="btn-danger btn-sm" onClick={() => removeTicket(item)} disabled={actionLoading === `${item.id}:remove`} title="Remove this application">
                            {actionLoading === `${item.id}:remove` ? "⟳" : "🗑"}
                          </button>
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

      {renderPagination({ marginTop: 16, marginBottom: 0 })}

      {editing && (
        <div className="modal-overlay" onClick={() => setEditing(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>Edit{editing.candidates ? ` — ${editing.candidates.name}` : ""}</h2>
            <div className="modal-body" style={{ display: "grid", gap: 12 }}>
              {editing.ai_apply && editing.candidates && <details className="card">
                <summary>AI Auto Apply activity</summary>
                <RunDetails activity={editing.ai_apply} applicationId={editing.id} jobId={editing.jobs?.id} job={editing.jobs} candidateId={editing.candidates.id}
                  staffActionsAllowed={!queueStagePresentation(editing).conflict && (editing.effective_application_stage ?? editing.ae_stage) === "ready_for_application" && !editing.applied_at && !editing.ae_applied_at}
                  onNavigate={() => setEditing(null)}
                  onHandoffChange={message => { setEditing(null); void refreshQueueInPlace(); if (message) setFeedback({kind:"success", text:message}); }}
                  onReconciled={() => { setEditing(null); void refreshQueueInPlace(); setFeedback({ kind: "success", text: "AE Applied recorded from the verified receipt." }); }} />
              </details>}
              <div className="field-group">
                <label>Owner</label>
                <select className="input" value={editing.assigned_to_user_id || ""} onChange={e => setEditing({ ...editing, assigned_to_user_id: e.target.value, assigned_to: users.find(u => u.user_id === e.target.value)?.display_name || "" })}>
                  <option value="">Unassigned</option>
                  {assignmentOwners.map(u => <option key={u.user_id} value={u.user_id}>{u.display_name || u.email}</option>)}
                </select>
              </div>
              <div className="field-group">
                <label>Due date</label>
                <input className="input" type="date" value={editing.assignment_due_at || ""} onChange={e => setEditing({ ...editing, assignment_due_at: e.target.value })} />
              </div>
              <div className="field-group">
                <label>Priority</label>
                <select className="input" value={editing.priority} onChange={e => setEditing({ ...editing, priority: e.target.value as any })}>
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div className="field-group">
                <label>Review status</label>
                <select className="input" value={editing.review_status} onChange={e => setEditing({ ...editing, review_status: e.target.value as any })}>
                  <option value="not_required">No review</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="changes_requested">Changes requested</option>
                </select>
              </div>
              <div className="field-group">
                <label>Note</label>
                <textarea className="input" rows={3} value={editing.assignment_note || ""} onChange={e => setEditing({ ...editing, assignment_note: e.target.value })} />
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn-outline" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn-primary" onClick={async () => {
                const res = await fetch(`/api/applications/${editing.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assigned_to_user_id: editing.assigned_to_user_id || null, assigned_to: editing.assigned_to || null, assignment_due_at: editing.assignment_due_at || null, priority: editing.priority, review_status: editing.review_status, assignment_note: editing.assignment_note || null }) });
                if (res.ok) { setEditing(null); load(page, false); setFeedback({ kind: "success", text: "Saved." }); }
                else { setFeedback({ kind: "error", text: "Save failed." }); }
              }}>Save</button>
            </div>
          </div>
        </div>
      )}
      {legacyBatch.length > 0 && (
        <LegacyPageFitBatch key={JSON.stringify(legacyBatch.map((target) => target.key))}
          targets={legacyBatch} onMeasured={recordLegacyPageFit} />
      )}

      {resumeQcItem && (
        <ResumeQcDialog
          applicationId={resumeQcItem.id}
          candidateName={resumeQcItem.candidates?.name || "Candidate"}
          jobTitle={resumeQcItem.jobs?.title || "Resume review"}
          company={resumeQcItem.jobs?.company ?? null}
          onClose={() => setResumeQcItem(null)}
          onSaved={() => { void refreshQueueInPlace(); }}
        />
      )}
      <WorkflowFindingsDialog
        workflowId={findingsItem?.workflow_id ?? null}
        ticketNumber={findingsItem?.app_number ?? null}
        candidate={findingsItem?.candidates?.name}
        job={findingsItem?.jobs?.title}
        company={findingsItem?.jobs?.company}
        onClose={() => setFindingsItem(null)}
        restoreFocus={() => findingsTrigger.current?.focus()}
      />
      <AlertDialog open={approvalConfirmation !== null} onOpenChange={open => { if (!open) setApprovalConfirmation(null); }}>
        <AlertDialogContent
          className="w-[calc(100%-2rem)] rounded-xl"
          onCloseAutoFocus={event => {
            event.preventDefault();
            approvalTrigger.current?.focus();
          }}
        >
          <AlertDialogTitle>{approvalConfirmation && approvalConfirmation.stage !== "applied"
            ? "Confirm saved résumé" : "Confirm résumé and application"}</AlertDialogTitle>
          {approvalConfirmation && (
            <p className="text-sm font-medium">
              {[approvalConfirmation.item.app_number && `A#${approvalConfirmation.item.app_number}`,
                approvalConfirmation.item.candidates?.name, approvalConfirmation.item.jobs?.title].filter(Boolean).join(" · ")}
            </p>
          )}
          <AlertDialogDescription>
            {approvalConfirmation && approvalConfirmation.stage !== "applied"
              ? `Confirm that you reviewed the current saved résumé in Studio. TalentOS will validate and archive that PDF, then move the ticket to ${(AE_STAGE_LABELS[approvalConfirmation.stage] ?? "").replace(/^[^ ]+ /, "")}. It is not marked applied.`
              : "Confirm that you reviewed the current saved résumé in Studio and submitted this application. TalentOS will validate and archive that PDF, then record AE Applied."}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (approvalConfirmation) void changeAeStage(approvalConfirmation.item.id, approvalConfirmation.stage, approvalConfirmation.revision);
            }}>{approvalConfirmation && approvalConfirmation.stage !== "applied" ? "Approve PDF and move" : "Approve PDF and mark applied"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function scoreLabel(value: number | null | undefined): string {
  return value == null || !Number.isFinite(Number(value)) ? "—" : `${Number(value).toFixed(1)}/10`;
}

function QueueScoreCell({ item }: { item: QueueItem }) {
  const average = item.average_score == null ? null : Number(item.average_score);
  const finalScore = item.workflow_score == null ? null : Number(item.workflow_score);
  const atsScore = hiringPanelScoreText(item.hiring_panel_ats_score);
  const panelFit = hiringPanelScoreText(item.hiring_panel_role_fit_score);
  const qualificationFit = item.qualification_fit_score == null ? null : Number(item.qualification_fit_score);
  const qualificationFitRange = item.qualification_fit_score_min == null || item.qualification_fit_score_max == null
    ? null
    : { min: Number(item.qualification_fit_score_min), max: Number(item.qualification_fit_score_max) };
  const hasQualificationStatus = Boolean(item.qualification_fit_status);
  const missingFit = missingQualificationFitDisplay(item.workflow_status);
  if (average == null && finalScore == null && atsScore == null && panelFit == null && !hasQualificationStatus && !item.workflow_id) {
    return <span className="text-muted" style={{ fontSize: 12 }}>Queued</span>;
  }
  const fitLabel = qualificationFit !== null
    ? `Qualification ${scoreLabel(qualificationFit)}${item.qualification_fit_status === "needs_review" ? " · needs review" : ""}`
    : qualificationFitRange
      ? `Qualification ${qualificationFitScoreText(null, qualificationFitRange)} · ${item.qualification_fit_status === "needs_review" ? "needs review" : "provisional"}${item.qualification_fit_evidence_coverage == null ? "" : ` · ${item.qualification_fit_evidence_coverage}% evidence`}`
    : item.qualification_fit_status === "needs_review"
      ? "Qualification: needs review"
      : item.qualification_fit_status === "insufficient_evidence"
        ? "Qualification: insufficient evidence"
        : item.qualification_fit_status === "scored"
          ? "Qualification: score missing"
          : missingFit.label.replace(/^Fit:/, "Qualification:");
  const fitTone = item.qualification_fit_status === "scored"
    ? qualificationFit === null ? "badge-warning" : "badge-success"
    : hasQualificationStatus
      ? "badge-warning"
      : missingFit.tone;
  const fitCoverageTitle = [
    item.qualification_fit_evidence_coverage == null ? null : `${item.qualification_fit_evidence_coverage}% candidate evidence coverage`,
    item.qualification_fit_job_grounding_coverage == null ? null : `${item.qualification_fit_job_grounding_coverage}% job-requirement grounding`,
  ].filter(Boolean).join("; ");
  const fitTitle = fitCoverageTitle
    ? `Evidence-based qualification fit; ${fitCoverageTitle}`
    : item.qualification_fit_evidence_coverage == null
      ? item.qualification_fit_status === "scored"
      ? "The scorecard status is scored, but its numeric score is missing. Check the stored scorecard."
      : hasQualificationStatus
        ? "Evidence-based qualification fit; see the scorecard status for why a numeric score is withheld."
        : missingFit.title
      : `Evidence-based qualification fit; ${item.qualification_fit_evidence_coverage}% candidate evidence coverage`;
  return (
    <div className="queue-score-cell">
      {average !== null && <span className="badge badge-info queue-score-badge" title="Average of available ATS, recruiter, role fit, truth, and Final QA scores. Qualification fit is excluded.">Avg {scoreLabel(average)}</span>}
      {atsScore !== null && <span className="text-muted queue-score-detail" title="Hiring Panel ATS score">ATS {atsScore}</span>}
      {panelFit !== null && <span className="text-muted queue-score-detail" title="Hiring Panel role-fit assessment">Panel Fit {panelFit}</span>}
      <span className={`badge ${fitTone} queue-score-badge`} title={fitTitle}>{fitLabel}</span>
      {finalScore !== null && <span className="text-muted queue-score-detail" title="Final Polish QA score">Final {scoreLabel(finalScore)}</span>}
    </div>
  );
}

function FindingsButton({ item, onFetchDetails }: { item: QueueItem; onFetchDetails: (item: QueueItem) => void }) {
  if (!item.workflow_id || (item.workflow_stage ?? 0) < 1) return null;
  return (
    <button className="btn-compact btn-sm" onClick={() => onFetchDetails(item)} aria-haspopup="dialog">
      📋 Findings
    </button>
  );
}

function legacyPageFitKey(item: QueueItem) {
  return JSON.stringify([item.id, item.workflow_resume_version_id, item.page_fit_resume_updated_at ?? null]);
}

function isNewerPageFitRead(current?: string, incoming?: string) {
  return Boolean(current && incoming && Date.parse(current) > Date.parse(incoming));
}

function PageFitBadge({ metrics }: { metrics?: PageFitMetrics | null }) {
  const pageFills = metrics?.pageUtilizations?.map((fill, index) =>
    `Page ${index + 1}: ${Math.round(fill * 100)}% filled`,
  ).join(" · ");
  return (
    <span
      style={{ fontSize: 11 }}
      className={metrics && (metrics.overflow || !metrics.readable) ? "text-danger" : "text-muted"}
      title={pageFills}
    >
      {formatPageFitSummary(metrics)}
    </span>
  );
}

/** Renders the AI Pipeline cell with state-based actions. */
function PipelineActions({
  item, pageFitMetrics, actionLoading, onStartWorkflow, onRegenerate, onFetchDetails, onRetryArchive, onReview,
  workflowStageLabel
}: {
  item: QueueItem;
  pageFitMetrics: PageFitMetrics | null;
  actionLoading: string | null;
  onStartWorkflow: (item: QueueItem) => void;
  onRegenerate: (item: QueueItem) => void;
  onFetchDetails: (item: QueueItem) => void;
  onRetryArchive?: (exportId: string) => Promise<void>;
  onReview: (wfId: string, action: string) => void;
  workflowStageLabel: (stage: number | null | undefined) => string;
}) {
  const genStatus = item.resume_generation_status;
  const wfStatus = item.workflow_status;
  const formattedWorkflowScore = formatScoreOutOfTen(item.workflow_score);

  // The current workflow controls the row while generation is active.
  if (wfStatus === "queued" || wfStatus === "running") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4, transition: "opacity 0.2s ease" }}>
        <span className={`badge badge-${wfStatus === "running" ? "info" : "warning"} pipeline-live-badge`}>
          <span className={`pipeline-live-dot ${wfStatus === "running" ? "pipeline-live-dot-running" : ""}`} />
          {wfStatus === "running" ? "Running" : "Queued"}
        </span>
        {item.workflow_stage !== null && item.workflow_stage !== undefined && (
          <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{workflowStageLabel(item.workflow_stage)}</span>
        )}
        {item.workflow_id && (
          <button className="btn-compact btn-sm" onClick={() => onFetchDetails(item)}>
            Details
          </button>
        )}
        <FindingsButton item={item} onFetchDetails={onFetchDetails} />
      </div>
    );
  }

  // Ready — show the tailored resume link. Gated on the real resume link
  // itself, not only resume_generation_status: an application can carry
  // more than one application_ai_workflows row over time (retries,
  // regenerates), and resume_generation_status reflects whichever workflow
  // touched it last - which can be a different, still-in-progress or
  // freshly re-queued row than the one that actually produced the resume
  // currently linked via tailored_resume_version_id. Confirmed live: an
  // application already showing a real Avg/Final score and a TAILORED
  // resume id still fell through to "Resume link missing" because a
  // sibling workflow's reset had just set resume_generation_status back to
  // 'queued'. wfStatus === "completed" is this workflow's own authoritative
  // terminal state, so a real resume id alongside it is trustworthy
  // regardless of what the shared status column currently says.
  if (item.workflow_resume_version_id && (genStatus === "ready" || wfStatus === "completed")) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="badge badge-success">✅ Generated</span>
        {formattedWorkflowScore !== null && (
          <span style={{ fontSize: 12 }}>QA: <strong>{formattedWorkflowScore}/10</strong></span>
        )}
        <PageFitBadge metrics={pageFitMetrics} />
        <button className="btn-primary btn-sm"
          onClick={() => openFaloodStudio("application_resume_version", item.workflow_resume_version_id!)}>
          ✏️ Open in Studio
        </button>
        {item.approved_resume_export_id && (
          <a className="btn-compact btn-sm" href={`/api/applications/${item.id}/resume-exports/${item.approved_resume_export_id}/download`}>
            Download approved PDF
          </a>
        )}
        {item.pdf_refresh_state === "pending" && <small>Updating approved PDF…</small>}
        {item.pdf_refresh_state === "blocked" && <small role="status">{item.pdf_refresh_error || "Check the saved PDF in Studio."}</small>}
        {item.approved_resume_archive_pending && (
          <>
            <small>{item.approved_resume_archive_state === "blocked" ? "SharePoint copy needs attention" : "SharePoint copy pending"}</small>
            {item.approved_resume_archive_state === "blocked" && item.approved_resume_export_id && onRetryArchive && (
              <button className="btn-compact btn-sm" disabled={actionLoading === `${item.id}:retry-archive`}
                onClick={() => void onRetryArchive(item.approved_resume_export_id!)}>
                Retry SharePoint copy
              </button>
            )}
          </>
        )}
        <button className="btn-compact btn-sm"
          onClick={() => onRegenerate(item)}
          disabled={actionLoading === `${item.id}:regenerate`}
          title="Restart the full AI pipeline from scratch and replace this tailored resume">
          {actionLoading === `${item.id}:regenerate` ? "⟳ Regenerating..." : "🔁 Regenerate"}
        </button>
        <FindingsButton item={item} onFetchDetails={onFetchDetails} />
      </div>
    );
  }

  // Failed
  if (wfStatus === "failed" || (!wfStatus && genStatus === "failed")) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="badge badge-danger">❌ Failed</span>
        {item.workflow_id && (
          <button className="btn-compact btn-sm" onClick={() => onFetchDetails(item)}>
            View error
          </button>
        )}
        <button className="btn-primary btn-sm"
          onClick={() => onStartWorkflow(item)}
          disabled={actionLoading === `${item.id}:workflow`}>
          {actionLoading === `${item.id}:workflow` ? "Retrying..." : "🔄 Retry"}
        </button>
        <FindingsButton item={item} onFetchDetails={onFetchDetails} />
      </div>
    );
  }

  // Human review needed — show Approve / Reject / Restart buttons
  if (genStatus === "human_review" || wfStatus === "waiting") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="badge badge-warning">Human Review</span>
        {formattedWorkflowScore !== null && (
          <span style={{ fontSize: 12 }}>QA: <strong>{formattedWorkflowScore}/10</strong></span>
        )}
        {(item.workflow_resume_version_id || pageFitMetrics) && <PageFitBadge metrics={pageFitMetrics} />}
        {item.workflow_id && (
          <>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <button className="btn-primary btn-sm"
                onClick={() => onReview(item.workflow_id!, "approve")}
                disabled={actionLoading === `${item.id}:approve`}>
                {actionLoading === `${item.id}:approve` ? "⟳" : "Approve"}
              </button>
              <button className="btn-compact btn-sm"
                onClick={() => { if (confirm("Reject this resume?")) onReview(item.workflow_id!, "reject"); }}
                disabled={actionLoading === `${item.id}:reject`}>
                {actionLoading === `${item.id}:reject` ? "⟳" : "Reject"}
              </button>
              <button className="btn-compact btn-sm"
                onClick={() => { if (confirm("Reject and restart from stage 1?")) onReview(item.workflow_id!, "reject_and_restart"); }}
                disabled={actionLoading === `${item.id}:restart`}>
                {actionLoading === `${item.id}:restart` ? "⟳" : "Restart"}
              </button>
            </div>
            <button className="btn-compact btn-sm" onClick={() => onFetchDetails(item)}>
              Details
            </button>
            <FindingsButton item={item} onFetchDetails={onFetchDetails} />
          </>
        )}
      </div>
    );
  }

  // Completed (no resume — shouldn't happen but handle gracefully)
  if (wfStatus === "completed") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="badge badge-success">✅ Completed</span>
        <span style={{ fontSize: 11 }} className="text-danger">
          Resume link missing
        </span>
        <button className="btn-compact btn-sm"
          onClick={() => onRegenerate(item)}
          disabled={actionLoading === `${item.id}:regenerate`}
          title="Restart the full AI pipeline from scratch to fix the missing resume">
          {actionLoading === `${item.id}:regenerate` ? "⟳ Regenerating..." : "🔁 Regenerate"}
        </button>
        {item.workflow_id && (
          <button className="btn-compact btn-sm" onClick={() => onFetchDetails(item)}>
            Details
          </button>
        )}
      </div>
    );
  }

  // Not started — show Generate button
  return (
    <button className="btn-primary btn-sm"
      onClick={() => onStartWorkflow(item)}
      disabled={actionLoading === `${item.id}:workflow`}>
      {actionLoading === `${item.id}:workflow` ? "⟳ Starting..." : "🤖 Generate"}
    </button>
  );
}
