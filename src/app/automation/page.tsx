"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./page.module.css";
import type {
  AutomationActivityEvent, AutomationControlState, AutomationOverview, AutomationPilotCandidate,
} from "@/lib/automationTypes";
import type { PilotReadiness } from "@/lib/automationReadinessTypes";
import { aiApplyAnswerMatcherRequest, findAiApplyAnswerMatchForSuggestion } from "@/lib/aiApplyAnswerMatcher";
import { parseAiApplyAnswerDraftPrefill, type AiApplyAnswerDraftPrefill } from "@/lib/aiApplyAnswerDraft";
import { ActivityTab, type ActivityFilters } from "./ActivityTab";
import { ApplicationRouteReviewPanel } from "./ApplicationRouteReviewPanel";
import { AgentsTab, navigatorConfidence, type AgentEdit } from "./AgentsTab";
import { ControlsTab, type PilotFormState } from "./ControlsTab";
import { HeaderBar } from "./HeaderBar";
import { LabPcsTab } from "./LabPcsTab";
import { NeedsYouTab } from "./NeedsYouTab";
import { OverviewTab } from "./OverviewTab";
import { PortalCoveragePanel } from "./PortalCoveragePanel";
import { StoppedTicketsTab } from "./StoppedTicketsTab";
import { VisualControlsPanel } from "./VisualControlsPanel";
import {
  canWrite, reasonProblem, type AgentSuggestion, type AnswerTicket, type Desk, type PromptProps, type PromptState,
} from "./shared";

const TABS = ["Overview", "Needs you", "Stopped tickets", "Application routes", "Portal coverage", "Controls", "Agents", "Lab PCs", "Activity"] as const;
type Tab = typeof TABS[number];
const JSON_HEADERS = { "Content-Type": "application/json" };

async function readJson(response: Response) {
  try { return await response.json(); } catch { return {}; }
}

export default function AutomationPage() {
  const [role, setRole] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Overview");
  const [overview, setOverview] = useState<AutomationOverview | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [pilotForm, setPilotForm] = useState<PilotFormState>({ candidateId: "", note: "" });
  const [pilot, setPilot] = useState<AutomationPilotCandidate[] | null>(null);
  const [pilotError, setPilotError] = useState("");
  const [readiness, setReadiness] = useState<PilotReadiness | null>(null);
  const [readinessError, setReadinessError] = useState("");
  const [agentEdits, setAgentEdits] = useState<Record<string, AgentEdit>>({});
  const [confidences, setConfidences] = useState<Record<string, number | null>>({});
  const [savingAgent, setSavingAgent] = useState<string | null>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [suggestions, setSuggestions] = useState<AgentSuggestion[]>([]);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [draftPrefills, setDraftPrefills] = useState<Record<string, AiApplyAnswerDraftPrefill>>({});
  const [activity, setActivity] = useState<AutomationActivityEvent[] | null>(null);
  const [filters, setFilters] = useState<ActivityFilters>({ applicationId: "", candidateId: "" });
  const busy = useRef(false);

  const canEdit = canWrite(role);
  const formOpen = prompt !== null || Object.keys(agentEdits).length > 0 || pilotForm.candidateId !== "" || pilotForm.note !== "";

  const loadOverview = useCallback(async () => {
    const response = await fetch("/api/automation/overview", { cache: "no-store" });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Could not load automation status.");
    setOverview(data as AutomationOverview);
    setRefreshedAt(new Date().toISOString());
    setError("");
  }, []);

  const loadDesk = useCallback(async () => {
    const response = await fetch("/api/ae-assist", { cache: "no-store" });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Could not load AE tickets.");
    setDesk(data as Desk);
    const suggestionResponse = await fetch("/api/ae-assist/suggestions", { cache: "no-store" });
    const suggestionData = await readJson(suggestionResponse);
    if (suggestionResponse.ok) setSuggestions(suggestionData.suggestions ?? []);
  }, []);

  const loadPilot = useCallback(async () => {
    try {
      const response = await fetch("/api/automation/pilot-candidates", { cache: "no-store" });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || "Could not load pilot candidates.");
      setPilot(data.candidates ?? []);
      setPilotError("");
    } catch (cause) { setPilotError(cause instanceof Error ? cause.message : "Could not load pilot candidates."); }
  }, []);

  const loadReadiness = useCallback(async () => {
    try {
      const response = await fetch("/api/automation/readiness", { cache: "no-store" });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || "Could not load pilot readiness.");
      setReadiness(data as PilotReadiness);
      setReadinessError("");
    } catch (cause) { setReadinessError(cause instanceof Error ? cause.message : "Could not load pilot readiness."); }
  }, []);

  const loadAgentConfidences = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/ai-apply-agents", { cache: "no-store" });
      const data = await readJson(response);
      if (!response.ok) return;
      const map: Record<string, number | null> = {};
      for (const agent of data.agents ?? []) {
        map[agent.automation_id] = agent.auto_min_confidence === null || agent.auto_min_confidence === undefined
          ? null : Number(agent.auto_min_confidence);
      }
      setConfidences(map);
    } catch { /* confidence is preserved best-effort */ }
  }, []);

  const loadActivity = useCallback(async (next: ActivityFilters) => {
    const params = new URLSearchParams({ limit: "100" });
    if (next.applicationId.trim()) params.set("applicationId", next.applicationId.trim());
    if (next.candidateId.trim()) params.set("candidateId", next.candidateId.trim());
    try {
      const response = await fetch(`/api/automation/activity?${params}`, { cache: "no-store" });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || "Could not load activity.");
      setActivity(data.events ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load activity."); }
  }, []);

  useEffect(() => {
    fetch("/api/bootstrap").then(r => r.ok ? r.json() : null)
      .then(data => setRole(data?.profile?.role ?? ""))
      .catch(() => setRole(""));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      if (cancelled || formOpen || busy.current) return;
      try { await loadOverview(); } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load automation status."); }
    };
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [loadOverview, formOpen]);

  useEffect(() => {
    if (tab === "Needs you") void loadDesk().catch(cause => setError(cause instanceof Error ? cause.message : "Could not load AE tickets."));
    if (tab === "Controls" && canEdit) { void loadPilot(); void loadReadiness(); }
    if (tab === "Agents" && canEdit) void loadAgentConfidences();
    if (tab === "Activity") void loadActivity({ applicationId: "", candidateId: "" });
  }, [tab, canEdit, loadDesk, loadPilot, loadReadiness, loadAgentConfidences, loadActivity]);

  async function send(url: string, method: string, body: unknown) {
    const response = await fetch(url, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || data.message || "Request failed.");
    return data;
  }

  async function confirmPrompt() {
    if (!prompt || busy.current) return;
    const problem = reasonProblem(prompt.reason);
    if (problem) { setPrompt({ ...prompt, error: problem }); return; }
    const reason = prompt.reason.trim();
    busy.current = true;
    setPrompt({ ...prompt, busy: true, error: "" });
    try {
      if (prompt.id === "pause") {
        await send("/api/automation/pause", "POST", { paused: !(overview?.paused ?? false), reason });
        setNotice(overview?.paused ? "AI Apply resumed." : "AI Apply paused.");
      } else if (prompt.id.startsWith("control:")) {
        const key = prompt.id.slice("control:".length);
        const current = overview?.controls.find((control: AutomationControlState) => control.key === key);
        await send(`/api/automation/controls/${encodeURIComponent(key)}`, "PUT", { enabled: !(current?.dbEnabled ?? false), reason });
        setNotice("Control updated.");
      } else if (prompt.id === "pilot-add") {
        await send("/api/automation/pilot-candidates", "POST", {
          candidateId: pilotForm.candidateId.trim(), ...(pilotForm.note.trim() ? { note: pilotForm.note.trim() } : {}), reason });
        setPilotForm({ candidateId: "", note: "" });
        setNotice("Pilot candidate added.");
      } else if (prompt.id.startsWith("pilot-remove:")) {
        const candidateId = prompt.id.slice("pilot-remove:".length);
        await send(`/api/automation/pilot-candidates/${encodeURIComponent(candidateId)}`, "DELETE", { reason });
        setNotice("Pilot candidate removed.");
      }
      setPrompt(null);
      busy.current = false;
      await Promise.all([loadOverview().catch(() => undefined), loadPilot()]);
    } catch (cause) {
      setPrompt(current => current ? { ...current, busy: false, error: cause instanceof Error ? cause.message : "Could not save." } : current);
    } finally { busy.current = false; }
  }

  const promptProps: PromptProps = {
    prompt,
    onOpen: id => { setNotice(""); setPrompt({ id, reason: "", error: "", busy: false }); },
    onReason: reason => setPrompt(current => current ? { ...current, reason } : current),
    onCancel: () => setPrompt(null),
    onConfirm: () => void confirmPrompt(),
  };

  async function saveAgent(automationId: string) {
    const edit = agentEdits[automationId];
    if (!edit || busy.current) return;
    const cap = Number(edit.cap);
    if (edit.cap.trim() !== "" && (!Number.isSafeInteger(cap) || cap < 1 || cap > 1000)) {
      setError("Hourly cap must be a whole number from 1 to 1000."); return;
    }
    const matching = automationId === "ai_apply_form_navigator" && edit.mode === "suggest";
    if (matching && !Object.hasOwn(confidences, automationId)) {
      setError("Reload agent settings before saving the navigator."); return;
    }
    const autoMinConfidence = matching ? navigatorConfidence(confidences[automationId], edit) : confidences[automationId] ?? null;
    if (matching && (autoMinConfidence === null || !Number.isFinite(autoMinConfidence) || autoMinConfidence < 0.95 || autoMinConfidence > 1)) {
      setError("Navigator confidence must be between 95% and 100%."); return;
    }
    busy.current = true; setSavingAgent(automationId); setError(""); setNotice("");
    try {
      await send("/api/admin/ai-apply-agents", "PATCH", {
        automationId, mode: edit.mode, autoMinConfidence,
        ...(edit.cap.trim() !== "" ? { maxCallsPerHour: cap } : {}),
      });
      setConfidences(current => ({ ...current, [automationId]:autoMinConfidence }));
      setAgentEdits(current => { const next = { ...current }; delete next[automationId]; return next; });
      setNotice("Agent setting saved.");
      busy.current = false;
      await loadOverview();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save agent setting.");
    } finally { busy.current = false; setSavingAgent(null); }
  }

  async function claimAnswerTicket(ticket: AnswerTicket) {
    if (busy.current) return;
    busy.current = true; setPendingId(ticket.application_id); setError(""); setNotice("");
    try {
      await send(`/api/ae-assist/answer-tickets/${ticket.application_id}/claim`, "POST", {});
      setNotice("Answer ticket assigned to you.");
      await loadDesk();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not claim this answer ticket.");
    } finally { busy.current = false; setPendingId(null); }
  }

  // Mirrors decideSuggestion in src/app/ae-assist/page.tsx (accept and reject only; edits stay on /ae-assist).
  async function decideSuggestion(suggestion: AgentSuggestion, decision: "accepted" | "rejected") {
    if (busy.current) return;
    busy.current = true; setPendingId(suggestion.id); setError(""); setNotice("");
    try {
      let answerDraft: AiApplyAnswerDraftPrefill | null = null;
      if (decision === "accepted" && suggestion.automation_id === "ai_apply_answer_matcher") {
        const ticket = desk?.answerTickets.find(item => item.application_id === suggestion.application_id);
        const match = findAiApplyAnswerMatchForSuggestion(desk?.answerTickets ?? [], suggestion.application_id, suggestion.id);
        if (!ticket || !match) throw new Error("This answer match is no longer current. Refresh the ticket and review it again.");
        const data = await send(`/api/applications/${encodeURIComponent(ticket.application_id)}/ai-apply-answer`, "POST", aiApplyAnswerMatcherRequest(match));
        if (data.approved !== true) throw new Error(data.error || "Could not approve this matched answer.");
        setNotice("Matched answer saved to the candidate profile. Final Apply remains manual.");
        await loadDesk();
        return;
      }
      if (decision === "accepted" && suggestion.automation_id === "ai_apply_answer_drafter") {
        const ticket = desk?.answerTickets.find(item => item.application_id === suggestion.application_id);
        answerDraft = ticket ? parseAiApplyAnswerDraftPrefill(suggestion.id, suggestion.payload, ticket.questions ?? []) : null;
        if (!ticket || !answerDraft) throw new Error("This draft is incomplete or its question is no longer waiting. Refresh the ticket.");
      }
      const data = await send("/api/ae-assist/suggestions", "PATCH", { suggestionId: suggestion.id, decision, kind: suggestion.kind });
      if (answerDraft) {
        setDraftPrefills(current => ({ ...current, [suggestion.application_id]: answerDraft! }));
        setNotice("Draft opened below. Review its cited sources and save it if correct.");
      }
      if (decision === "accepted" && suggestion.kind === "destination_resolution") {
        const route = data.route as { status?: string; reason?: string | null } | undefined;
        setNotice(route?.status === "queued" ? "Employer destination approved and the ticket was routed for preparation. Final Apply remains manual."
          : `Employer destination approved. Routing needs attention${route?.reason ? `: ${route.reason}` : "."}`);
      }
      await loadDesk();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save suggestion decision.");
    } finally { busy.current = false; setPendingId(null); }
  }

  // One request per link, so each keeps its own checks and routing.
  async function confirmEmployerLinks(chosen: AgentSuggestion[]) {
    if (busy.current) return;
    busy.current = true; setPendingId("employer-links"); setError(""); setNotice("");
    let saved = 0, queued = 0;
    try {
      for (const item of chosen) {
        try {
          const data = await send("/api/ae-assist/suggestions", "PATCH", { suggestionId: item.id, decision: "accepted", kind: item.kind });
          saved += 1;
          if ((data.route as { status?: string } | undefined)?.status === "queued") queued += 1;
        } catch { /* Counted below. The link stays on the desk. */ }
      }
      setNotice(`${saved} of ${chosen.length} employer links confirmed, ${queued} routed for preparation.` +
        (saved < chosen.length ? " The rest were not saved. Check them below." : "") + " Final Apply remains manual.");
      await loadDesk();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not refresh the desk.");
    } finally { busy.current = false; setPendingId(null); }
  }

  const visibleTabs = useMemo(() => TABS.filter(name => !["Controls","Stopped tickets","Portal coverage","Application routes"].includes(name) || canEdit), [canEdit]);

  return <main className={styles.page}>
    <HeaderBar overview={overview} refreshedAt={refreshedAt} canEdit={canEdit} prompt={promptProps} />
    <p className={styles.help}>Final Apply is never clicked by automation. <Link href="/ae-assist">AE assist desk</Link></p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <div className={styles.tabs} role="tablist" aria-label="Automation sections">
      {visibleTabs.map(name => <button key={name} type="button" role="tab" id={`tab-${name}`}
        aria-selected={tab === name} aria-controls="automation-panel" className={styles.tab}
        onClick={() => setTab(name)}>{name}</button>)}
    </div>
    <div role="tabpanel" id="automation-panel" aria-labelledby={`tab-${tab}`}>
      {!overview && !error && <p role="status">Loading automation status...</p>}
      {tab === "Overview" && overview && <OverviewTab overview={overview} />}
      {tab === "Needs you" && <NeedsYouTab desk={desk} suggestions={suggestions} pending={pendingId}
        draftPrefills={draftPrefills} onClaim={claimAnswerTicket} onDecide={decideSuggestion}
        onConfirmLinks={confirmEmployerLinks} canEdit={canEdit} />}
      {tab === "Stopped tickets" && canEdit && <StoppedTicketsTab />}
      {tab === "Application routes" && canEdit && <ApplicationRouteReviewPanel canApprove={role === "admin"} canResolve={canEdit} />}
      {tab === "Portal coverage" && canEdit && <PortalCoveragePanel canEdit={canEdit} />}
      {tab === "Controls" && canEdit && <VisualControlsPanel admin={role === "admin"} />}
      {tab === "Controls" && overview && <ControlsTab controls={overview.controls} canEdit={canEdit} prompt={promptProps}
        pilot={pilot} pilotError={pilotError} pilotForm={pilotForm} onPilotForm={setPilotForm}
        readiness={readiness} readinessError={readinessError} />}
      {tab === "Agents" && overview && <AgentsTab agents={overview.agents} preparation={overview.preparation} canEdit={canEdit} edits={agentEdits} confidences={confidences}
        savingId={savingAgent} onEdit={(id, edit) => setAgentEdits(current => ({ ...current, [id]: edit }))}
        onSave={id => void saveAgent(id)} />}
      {tab === "Lab PCs" && overview && <LabPcsTab workers={overview.workers} />}
      {tab === "Activity" && <ActivityTab events={activity} filters={filters} onFilters={setFilters}
        onApply={() => void loadActivity(filters)} />}
    </div>
  </main>;
}
