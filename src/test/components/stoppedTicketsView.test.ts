import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StoppedTicketsView } from "@/app/automation/StoppedTicketsTab";

const render = (props: Partial<Parameters<typeof StoppedTicketsView>[0]> = {}) =>
  renderToStaticMarkup(createElement(StoppedTicketsView, {
    summary: { generatedAt: "2026-12-24T00:00:00.000Z", aiApplyEnabled: true, paused: true, readyUnapplied: 2,
      review: { last7: 3, last30: 9 }, applied: null },
    tickets: [{ id: "a1", appNumber: 42, candidate: "Synthetic One", title: "Role", company: "Company", host: "jobs.example",
      stop: "pilot_not_enrolled", owner: "Automation manager", alsoFailing: ["Site policy"] }],
    complete: true, error: "", schemaError: "", onReload: () => {},
    schema: { generatedAt: "2026-12-24T00:00:00.000Z",
      migrations: [{ file: "202_ai_apply_interventions", status: "missing", missing: ["table ai_apply_interventions"] }] },
    ...props,
  }));

describe("stopped tickets view", () => {
  it("shows the reason, next step, ticket link, totals and missing objects", () => {
    const html = render();
    expect(html).toContain("Not in the AI Apply pilot");
    expect(html).toContain("Add the candidate to the pilot");
    expect(html).toContain('href="/application-queue?applicationId=a1"');
    expect(html).toContain("Also blocked by: Site policy (1)");
    expect(html).toContain("AI Apply is paused");
    expect(html).toContain("table ai_apply_interventions");
    expect(html).toContain("1 migrations have missing objects");
    expect(html).toContain("Not available");
  });

  it("says it is still checking instead of showing partial counts as final", () => {
    const html = render({ complete: false, tickets: [], schema: null });
    expect(html).toContain("Checking: 0 of 2");
    expect(html).not.toContain("No Ready tickets are waiting");
  });
});
