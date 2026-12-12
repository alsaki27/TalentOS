import { afterEach, describe, expect, it, vi } from "vitest";
import { aeReviewScopeSql } from "@/server/services/browserWorkerSubmissionService";

describe("review-before-submit gate", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("stays off when only live browser help is allowed", () => {
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_ENABLED", "");
    expect(aeReviewScopeSql("q")).toBeNull();
  });

  it("applies to every PC when its own flag is on with no scope", () => {
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_ENABLED", "true");
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS", "");
    expect(aeReviewScopeSql("q")).toBe("TRUE");
  });

  it("limits to the listed PCs and rejects malformed scope", () => {
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_ENABLED", "true");
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS", "11111111-1111-4111-8111-111111111111");
    expect(aeReviewScopeSql("q")).toBe("q.worker_id IN ('11111111-1111-4111-8111-111111111111'::uuid)");
    vi.stubEnv("AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS", "not-a-uuid");
    expect(() => aeReviewScopeSql("q")).toThrow();
  });
});
