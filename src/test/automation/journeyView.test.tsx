import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TicketJourney } from "@/lib/automationJourneyTypes";
import { TicketJourneyView } from "@/app/automation/tickets/[applicationId]/TicketJourneyView";
import { ActivityTab } from "@/app/automation/ActivityTab";

const journey: TicketJourney = {
  application: { id: "11111111-1111-4111-8111-111111111111", appNumber: 7, candidateId: "c1", candidateName: "Test Candidate",
    jobTitle: "Engineer", company: "Acme", stage: "applied" },
  reachedReadyAt: "2026-12-01T09:00:00.000Z",
  missing: ["employer_account_recovery_requests"],
  entries: [
    { at: "2026-12-01T08:00:00.000Z", source: "stage_history", kind: "earlier_stage", title: "new to in ai pipeline", detail: { toStage: "in_ai_pipeline" } },
    { at: "2026-12-01T09:00:00.000Z", source: "stage_history", kind: "reached_ready", title: "Reached Ready for AE Application", detail: {} },
    { at: "2026-12-01T09:30:00.000Z", source: "worker_queue", kind: "queue_job_result", title: "job 1 needs human",
      detail: { reason: "missing_required_answers", missingQuestionCount: 2, extra: null } },
    { at: "2026-12-01T12:00:00.000Z", source: "applications", kind: "final_applied", title: "Applied", detail: { evidenceSource: "ai_auto_apply" } },
  ],
};
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("TicketJourneyView", () => {
  it("renders the timeline in order with the ready line and collapsed earlier history", () => {
    const html = render(createElement(TicketJourneyView, { journey }));
    expect(html).toContain("Ticket journey #7");
    expect(html).toContain("Test Candidate");
    expect(html).toContain("Reached Ready for AE Application at 2026-12-01 09:00:00 UTC");
    expect(html).toMatch(/<details>[\s\S]*Earlier stage history \(1\)[\s\S]*new to in ai pipeline[\s\S]*<\/details>/);
    expect(html.indexOf("Reached Ready")).toBeLessThan(html.indexOf("job 1 needs human"));
    expect(html.indexOf("job 1 needs human")).toBeLessThan(html.indexOf("Applied"));
    expect(html).toContain("missing required answers");
    expect(html).toContain("missingQuestionCount");
    expect(html).toContain("evidenceSource");
    expect(html).toContain("employer_account_recovery_requests");
    expect(html).toContain('role="status"');
  });

  it("does not render null details", () => {
    expect(render(createElement(TicketJourneyView, { journey }))).not.toContain(">extra<");
  });

  it("renders loading and error states", () => {
    expect(render(createElement(TicketJourneyView, { journey: null, loading: true }))).toContain("Loading ticket journey");
    const html = render(createElement(TicketJourneyView, { journey: null, error: "Ticket not found." }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Ticket not found.");
  });

  it("says so when there are no events", () => {
    const html = render(createElement(TicketJourneyView, { journey: { ...journey, entries: [], reachedReadyAt: null, missing: [] } }));
    expect(html).toContain("No journey events found.");
    expect(html).toContain("does not show when this ticket reached");
  });
});

it("activity tab links each ticket id to its journey", () => {
  const html = render(createElement(ActivityTab, {
    events: [{ id: "e1", createdAt: "2026-12-01T09:00:00Z", applicationId: journey.application.id, candidateId: "c1", stage: "routing",
      eventType: "routed", actorType: "system", automationId: null, payload: {} }],
    filters: { applicationId: "", candidateId: "" }, onFilters: () => {}, onApply: () => {},
  }));
  expect(html).toContain(`href="/automation/tickets/${journey.application.id}"`);
});
