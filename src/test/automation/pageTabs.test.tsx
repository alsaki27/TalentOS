import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  AutomationActivityEvent, AutomationControlState, AutomationOverview, AutomationPilotCandidate,
} from "@/lib/automationTypes";
import { ActivityTab } from "@/app/automation/ActivityTab";
import { AgentsTab, navigatorConfidence, postingSiteStatus } from "@/app/automation/AgentsTab";
import { ControlsTab } from "@/app/automation/ControlsTab";
import { HeaderBar, automationStatus } from "@/app/automation/HeaderBar";
import { LabPcsTab } from "@/app/automation/LabPcsTab";
import { NeedsYouTab } from "@/app/automation/NeedsYouTab";
import { OverviewTab } from "@/app/automation/OverviewTab";
import { canWrite, type Desk, type PromptProps } from "@/app/automation/shared";

const noop = vi.fn();
const prompt: PromptProps = { prompt: null, onOpen: noop, onReason: noop, onCancel: noop, onConfirm: noop };

function control(over: Partial<AutomationControlState>): AutomationControlState {
  return { key: "ae_live_handoff", label: "AE live browser help", description: "Live help for AEs.",
    envVar: "AE_LIVE_HANDOFF_ENABLED", envAllows: true, dbEnabled: false, effective: false,
    updatedAt: null, updatedBy: null, reason: null, ...over };
}
const overview: AutomationOverview = {
  generatedAt: "2026-12-12T10:00:00Z", paused: false,
  controls: [control({}), control({ key: "ats_preparation", label: "ATS form preparation",
    envVar: "AI_APPLY_ATS_PREPARATION_ENABLED", envAllows: false })],
  queue: { queued: 3, leased: 1, parked: 2, prepared: 4, needs_human: 5, failed: 6, submission_unknown: 0 },
  handoffs: { open: 2, parked: 1, oldestParkedMinutes: 42 },
  workers: [{ id: "w1", label: "Lab PC 1", lastSeenAt: "2026-12-12T09:59:00Z", online: true, advertisedCandidates: 3, currentApplicationId: "app-1" },
    { id: "w2", label: "Lab PC 2", lastSeenAt: null, online: false, advertisedCandidates: 0, currentApplicationId: null }],
  agents: [{ automationId: "ai_apply_answer_matcher", label: "Answer matcher", mode: "suggest", maxCallsPerHour: 20,
    runs24h: 10, ok24h: 9, errors24h: 1, suggestionsPending: 2 }],
  outbox: { pending: 1, running: 0, failed: 0, oldestPendingMinutes: 3 },
  recovery: { active: 1, failed24h: 0, completed24h: 2 },
  answersNeeded: 4, reviewReady: 7, cost24hUsd: 1.5, missing: [],
};
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("automation page header", () => {
  it("shows the pause button only to admin and manager", () => {
    for (const role of ["admin", "manager"]) {
      const html = render(createElement(HeaderBar, { overview, refreshedAt: null, canEdit: canWrite(role), prompt }));
      expect(html).toContain("Pause all AI Apply");
    }
    const ae = render(createElement(HeaderBar, { overview, refreshedAt: null, canEdit: canWrite("application_engineer"), prompt }));
    expect(ae).not.toContain("Pause all AI Apply");
    expect(ae).not.toContain("Resume");
  });
  it("offers Resume and a Paused label when paused, and a reason field when prompted", () => {
    const paused = { ...overview, paused: true };
    const html = render(createElement(HeaderBar, { overview: paused, refreshedAt: null, canEdit: true,
      prompt: { ...prompt, prompt: { id: "pause", reason: "", error: "", busy: false } } }));
    expect(html).toContain("Resume");
    expect(html).toContain("Status: Paused");
    expect(html).toContain("3 to 300 characters");
    expect(automationStatus(overview)).toBe("Off");
  });
});

describe("controls tab", () => {
  const pilot: AutomationPilotCandidate[] = [{ candidateId: "c-1", name: "Ada", active: true, addedAt: "2026-12-01T00:00:00Z", note: "first" }];
  const props = { controls: overview.controls, canEdit: true, prompt, pilot, pilotForm: { candidateId: "", note: "" }, onPilotForm: noop };
  it("locks controls with the Cloudflare message when the environment disallows them", () => {
    const html = render(createElement(ControlsTab, props));
    expect(html).toContain("Turn on AI_APPLY_ATS_PREPARATION_ENABLED in Cloudflare first");
    expect(html).not.toContain("Turn on AE_LIVE_HANDOFF_ENABLED in Cloudflare first");
    expect(html).toMatch(/aria-pressed="false" disabled=""/);
    expect(html).toContain("Ada");
    expect(html).toContain("Add candidate");
  });
  it("is not shown to non-managers", () => {
    const html = render(createElement(ControlsTab, { ...props, canEdit: false }));
    expect(html).not.toContain("Add candidate");
    expect(html).toContain("Only admins and managers");
  });
});

describe("agents tab", () => {
  it("checks exact destinations locally without echoing private query parameters",()=>{
    const sites=[{host:"careers.example.org",portal:"generic"}];
    const url="https://careers.example.org/jobs/1?ref=private";
    expect(postingSiteStatus(url,sites)).toContain("Configured on the server");
    expect(postingSiteStatus("https://hiringcafe.com/job/engineer",sites,true)).toContain("Public HTTPS preparation enabled");
    for(const board of ["jobs.indeed.com","www.glassdoor.com","uk.indeed.co.uk"])
      expect(postingSiteStatus("https://"+board+"/jobs/1",sites,true)).toContain("Excluded");
    expect(postingSiteStatus("https://x.local/job",sites,true)).not.toContain("preparation enabled");
    expect(postingSiteStatus(url,sites)).not.toContain("private");
    expect(postingSiteStatus(url.replace(".org",".org.other.net"),sites)).toContain("needs approval");
    expect(postingSiteStatus("https://jobs.indeed.com/jobs/1",sites)).toContain("Excluded");
    for(const value of [url+"#a",url.replace("https","http"),url.replace("careers","me@careers")])
      expect(postingSiteStatus(value,sites)).toContain("complete HTTPS");
  });
  it("offers 95% for navigator suggestions and retains stricter existing thresholds", () => {
    const edit = { mode:"suggest" as const, cap:"60" };
    expect(navigatorConfidence(null,edit)).toBe(0.95);
    expect(navigatorConfidence(0.98,edit)).toBe(0.98);
    expect(navigatorConfidence(null,{ ...edit,confidence:"97" })).toBe(0.97);
    const id = "ai_apply_form_navigator";
    const html = render(createElement(AgentsTab, { agents:[{ ...overview.agents![0], automationId:id }],
      canEdit:true, edits:{ [id]:edit }, savingId:null, onEdit:noop, onSave:noop }));
    expect(html).toContain("Minimum confidence (%)");
    expect(html).toContain('value="95"');
  });
  const edits = {};
  it("disables the mode dropdown for application engineers", () => {
    const html = render(createElement(AgentsTab, { agents: overview.agents, canEdit: canWrite("application_engineer"), edits, savingId: null, onEdit: noop, onSave: noop }));
    expect(html).toMatch(/<select[^>]*disabled/);
    expect(html).not.toContain(">Save<");
    expect(html).toContain("Answer matcher");
  });
  it("enables the dropdown and save for managers", () => {
    const html = render(createElement(AgentsTab, { agents: overview.agents, canEdit: canWrite("manager"), edits, savingId: null, onEdit: noop, onSave: noop }));
    expect(html).not.toMatch(/<select[^>]*disabled/);
    expect(html).toContain(">Save<");
    for (const mode of ["off", "shadow", "suggest", "auto"]) expect(html).toContain(`>${mode}</option>`);
  });
});

describe("overview, lab PCs, activity, needs you", () => {
  it("shows the missing tables note and Not available for null sections", () => {
    const html = render(createElement(OverviewTab, { overview: { ...overview, queue: null, outbox: null, missing: ["browser_worker_queue_jobs", "ai_apply_outbox"] } }));
    expect(html).toContain("Not installed yet: browser_worker_queue_jobs, ai_apply_outbox");
    expect(html).toContain("Not available");
    expect(html).toContain('role="status"');
  });
  it("renders every overview card", () => {
    const html = render(createElement(OverviewTab, { overview }));
    for (const title of ["Queue by status", "Live help tickets", "Answers needed", "Review ready", "Outbox health", "Account recovery", "Agent errors (24 h)", "Cost (24 h)"]) expect(html).toContain(title);
    expect(html).toContain("$1.50");
    expect(html).not.toContain("Not installed yet");
  });
  it("lists workers with online text", () => {
    const html = render(createElement(LabPcsTab, { workers: overview.workers }));
    expect(html).toContain("Online");
    expect(html).toContain("Offline");
    expect(html).toContain("app-1");
  });
  it("renders activity newest first", () => {
    const events: AutomationActivityEvent[] = [
      { id: "1", createdAt: "2026-12-01T00:00:00Z", applicationId: "a", candidateId: "c", stage: "queue", eventType: "old_event", actorType: "system", automationId: null, payload: {} },
      { id: "2", createdAt: "2026-12-02T00:00:00Z", applicationId: "a", candidateId: "c", stage: "queue", eventType: "new_event", actorType: "system", automationId: null, payload: {} },
    ];
    const html = render(createElement(ActivityTab, { events, filters: { applicationId: "", candidateId: "" }, onFilters: noop, onApply: noop }));
    expect(html.indexOf("new event")).toBeGreaterThan(-1);
    expect(html.indexOf("new event")).toBeLessThan(html.indexOf("old event"));
  });
  it("renders needs-you sections, linking live help to /ae-assist", () => {
    const desk: Desk = { enabled: true, viewerId: "u", canManageAssignments: false, answerTickets: [{
      application_id: "app-3", candidate_id: "c3", candidate_name: "Lee", job_title: "Developer", company_name: "Example",
      app_number: 7, assigned_to_user_id: "u", questions: ["Can you work an evening shift?"], questionIndices: [0], runId: "run-3",
    }],
      handoffs: [{ id: "h1", phase: "gate", reason: "captcha", origin: "worker", status: "parked", ae_user_id: null, ae_name: null,
        ae_lease_expires_at: null, deadline_at: "2026-12-12T12:00:00Z", created_at: "2026-12-12T10:00:00Z", verification_note: null,
        application_id: "app-1", candidate_id: "c1", candidate_name: "Ada", job_title: "Engineer", company_name: "Acme", worker_label: "Lab PC 1", app_number: 5 }],
      reviewTickets: [{ application_id: "app-2", app_number: 6, ae_stage: "ready_for_review", candidate_id: "c2", candidate_name: "Bo", job_title: "Dev", company_name: "Beta" }] };
    const html = render(createElement(NeedsYouTab, { desk, suggestions: [], pending: null, draftPrefills: {}, onClaim: noop, onDecide: noop }));
    expect(html).toContain('href="/ae-assist"');
    expect(html).toContain("captcha");
    expect(html).toContain("The worker paused for a verified answer.");
    expect(html).toContain("Can you work an evening shift?");
    expect(html).toContain("/application-queue?applicationId=app-2");
  });
});
