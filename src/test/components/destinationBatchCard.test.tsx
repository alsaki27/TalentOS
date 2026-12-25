import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DestinationBatchCard, tickedRows } from "@/components/candidates/DestinationBatchCard";
import type { AgentSuggestion } from "@/app/automation/shared";

const row = (id: string) => ({ id, app_number: null, candidate_name: `Person ${id}`, job_title: "Engineer",
  company_name: "Acme", payload: { resolvedUrl: `https://job-boards.greenhouse.io/acme/jobs/${id}` } }) as unknown as AgentSuggestion;

describe("employer link batch card", () => {
  it("shows every link and the number a click will confirm", () => {
    const html = renderToStaticMarkup(createElement(DestinationBatchCard,
      { suggestions: [row("1"), row("2")], busy: false, onConfirm: vi.fn(), onReject: vi.fn() }));
    expect(html).toContain('href="https://job-boards.greenhouse.io/acme/jobs/2"');
    expect(html).toContain("Confirm 2 links");
  });
  it("confirms only the rows shown and still ticked", () => {
    expect(tickedRows([row("1"), row("2")], new Set(["2", "not-shown"]))).toEqual([row("1")]);
  });
});
