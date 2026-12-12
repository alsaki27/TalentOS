import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PilotReadiness } from "@/lib/automationReadinessTypes";
import { ReadinessPanel } from "@/app/automation/ReadinessPanel";
import { ControlsTab } from "@/app/automation/ControlsTab";
import type { PromptProps } from "@/app/automation/shared";

const readiness: PilotReadiness = {
  generatedAt: "2026-12-12T10:00:00Z", ready: false, summary: { pass: 1, fail: 1, unknown: 1 },
  checks: [
    { id: "schema", label: "Database schema installed", status: "pass", detail: "All 13 AI Apply tables are installed.", fix: "Nothing to do." },
    { id: "worker_online", label: "A lab PC worker is online", status: "fail", detail: "None seen.", fix: "Start the browser worker on a lab PC." },
    { id: "agents", label: "AI agents are not in auto mode", status: "unknown", detail: "Cannot check: table ai_automations.", fix: "Run the schema script." },
  ],
};
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("ReadinessPanel", () => {
  it("shows status as text, the detail, and the fix for non-passing items", () => {
    const html = render(createElement(ReadinessPanel, { readiness }));
    expect(html).toContain("Pilot readiness");
    expect(html).toContain(">Pass<");
    expect(html).toContain(">Fail<");
    expect(html).toContain(">Unknown<");
    expect(html).toContain("Start the browser worker on a lab PC.");
    expect(html).toContain("Run the schema script.");
    expect(html).not.toContain("Nothing to do.");
    expect(html).toContain("1 pass");
    expect(html).toContain("Not ready yet");
  });
  it("says ready when every check passes", () => {
    const html = render(createElement(ReadinessPanel, { readiness: { ...readiness, ready: true, checks: [readiness.checks[0]] } }));
    expect(html).toContain("Ready: every check passes.");
  });
  it("renders loading and error states", () => {
    expect(render(createElement(ReadinessPanel, { readiness: null }))).toContain("Checking pilot readiness");
    const html = render(createElement(ReadinessPanel, { readiness: null, error: "Could not load pilot readiness." }));
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("Checking pilot readiness");
  });
  it("is mounted at the top of the Controls tab", () => {
    const noop = vi.fn();
    const prompt: PromptProps = { prompt: null, onOpen: noop, onReason: noop, onCancel: noop, onConfirm: noop };
    const html = render(createElement(ControlsTab, { controls: [], canEdit: true, prompt, pilot: [], pilotForm: { candidateId: "", note: "" },
      onPilotForm: noop, readiness }));
    expect(html.indexOf("Pilot readiness")).toBeGreaterThan(-1);
    expect(html.indexOf("Pilot readiness")).toBeLessThan(html.indexOf("Automation controls"));
  });
});
