import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/server/db/neon", () => mocks);
vi.mock("@/server/services/submissionSchema", () => ({ dismissalColumnsReady: async () => true }));
import { auditSubmissionRecordObservations } from "@/server/services/submissionRecordAuditService";

describe("read-only submission history audit", () => {
  beforeEach(() => vi.clearAllMocks());

  it("scans active candidates and returns review groups without writing facts", async () => {
    mocks.query.mockResolvedValueOnce([{candidateId:"c1",email:"right@example.com",accountEmail:null}])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{host:"jobs.example.com"}])
      .mockResolvedValueOnce([{ id: "e1", candidateId: "c1", instanceId: "i1",
        question: "Are you able to work weekends?", answer: "Yes", pageUrl: "https://jobs.example.com/apply",
        fieldKey: "weekends", fieldType: "text", eventType: "change", recordedAt: "2026-01-01T00:00:00Z" }]);
    const result = await auditSubmissionRecordObservations("00000000-0000-4000-8000-000000000001");
    expect(result.complete).toBe(true);
    expect(result.scanned).toBe(1);
    expect(result.groups[0].sourceEventIds).toEqual(["e1"]);
    expect(result.groups[0].proposedAnswer).toBe("Yes");
    expect(mocks.query).toHaveBeenCalledTimes(4);
    const [statement, params] = mocks.query.mock.calls[3];
    expect(statement).toContain("c.status='active'");
    expect(statement).toContain("length(s.answer) BETWEEN 1 AND 1500");
    expect(statement).toContain("s.dismissed_at IS NULL");
    expect(statement).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
    expect(params[0]).toBe("00000000-0000-4000-8000-000000000001");
  });
});
