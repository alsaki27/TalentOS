import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunDetails } from "@/app/ai-apply-queue/AiApplyActivity";
import { aiApplyReason, aiApplyResolutionLink, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import { aiApplyStaffHandoff, canTakeOverAiWorkerBlock } from "@/lib/aiApplyStaffHandoff";
import inventory from "@/test/fixtures/workerStopReasons.json";

const genericReason = "The worker reported an issue without further details. Check the application ticket and its recorded reason.";
const terminal: AiApplyActivity = {
  requestId: "run-1", status: "needs_human", workerId: "pc-1", workerLabel: "Test PC",
  workerLastSeenAt: "2026-12-14T00:02:00Z", requestedBy: "staff-1", requestedByName: "Test AE",
  createdAt: "2026-12-14T00:00:00Z", startedAt: "2026-12-14T00:01:00Z", completedAt: "2026-12-14T00:02:00Z",
  attempt: 1, reason: "future_preparation_blocker", missingQuestions: [],
};
const render = (reason: string, overrides: Partial<AiApplyActivity> = {}, current = true) => renderToStaticMarkup(
  createElement(RunDetails, { activity: { ...terminal, reason, ...overrides }, candidateId: "candidate-1",
    applicationId: "application-1", current }),
);

describe("pinned worker preparation stop-reason map", () => {
  it("keeps a unique dated inventory with a source and exactly one documented existing staff path per stop", () => {
    expect(inventory.workerRevision).toMatch(/^[a-f0-9]{40}$/);
    expect(inventory.hashBasis).toContain("raw Git blob bytes");
    const producers = new Set(inventory.producers.map(producer => producer.path));
    expect(producers.size).toBe(inventory.producers.length);
    for (const producer of inventory.producers) expect(producer.sha256).toMatch(/^[a-f0-9]{64}$/);
    const codes = inventory.reasons.map(row => row.reason);
    expect(new Set(codes).size).toBe(codes.length);
    for (const row of inventory.reasons) {
      expect(row.reason).toMatch(/^[a-z0-9_]+$/);
      expect(producers.has(row.source.path), row.reason).toBe(true);
      expect(Number.isInteger(row.source.line) && row.source.line > 0, row.reason).toBe(true);
      expect(["category", "manual_fallback", "protected"], row.reason).toContain(row.staffPath);
      if (row.staffPath === "category") expect(row.category, row.reason).toBeTruthy();
      else expect(row.category, row.reason).toBeNull();
      if (row.staffPath === "protected") expect("policy" in row && row.policy, row.reason).toBeTruthy();
    }
  });

  it.each(inventory.reasons)("explains $reason without the unclassified-issue fallback", ({ reason }) => {
    const explanation = aiApplyReason(reason);
    expect(explanation.trim(), reason).not.toBe("");
    expect(explanation, reason).not.toBe(genericReason);
  });

  it.each(inventory.reasons)("preserves the existing staff path and takeover guard for $reason", row => {
    expect(aiApplyStaffHandoff(row.reason), row.reason).toBe(row.category);
    for (const status of ["needs_human", "failed"]) {
      expect(canTakeOverAiWorkerBlock(status, row.reason), row.reason).toBe(row.takeover);
    }
    for (const status of ["queued", "leased", "submitting", "submitted", "submission_unknown", "receipt_sync_pending"]) {
      expect(canTakeOverAiWorkerBlock(status, row.reason), `${row.reason}: ${status}`).toBe(false);
    }
  });

  it("keeps an unknown terminal reason visible with generic guidance and the existing manual ticket path", () => {
    const reason = "future_preparation_blocker";
    const html = render(reason);
    expect(aiApplyReason(reason)).toBe(genericReason);
    expect(html).toContain(genericReason);
    expect(html).toContain(`<code>${reason}</code>`);
    expect(html).toContain("Take over manually");
    expect(aiApplyResolutionLink({ ...terminal, reason }, "candidate-1", "application-1")?.href)
      .toBe("/application-queue?applicationId=application-1");
  });

  it.each(inventory.reasons.filter(row => row.staffPath === "protected"))(
    "does not expose manual takeover for the protected $reason outcome", ({ reason }) => {
      expect(render(reason)).not.toContain("Take over manually");
    },
  );

  it("does not let the unknown-reason fallback reopen stale or submission-related results", () => {
    const reason = "future_preparation_blocker";
    expect(render(reason, {}, false)).not.toContain("Take over manually");
    for (const status of ["submission_unknown", "receipt_sync_pending", "submitted"]) {
      expect(render(reason, { status })).not.toContain("Take over manually");
    }
    for (const pending of [{ submissionStartedAt: terminal.startedAt }, { receiptReference: "receipt-1" }]) {
      expect(render(reason, pending)).not.toContain("Take over manually");
    }
  });
});
