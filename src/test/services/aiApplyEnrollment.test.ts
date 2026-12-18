import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/server/services/automationControls", () => ({
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));

import { aiApplyEnrollmentSql, aiApplyQueueEnrollmentSql } from "@/server/services/aiApplyEnrollment";

beforeEach(() => {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
  vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", "11111111-1111-4111-8111-111111111111");
  vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", "22222222-2222-4222-8222-222222222222");
});

afterEach(() => vi.unstubAllEnvs());

it("keeps normal enrollment narrow while allowing an explicitly marked manual queue row", () => {
  const pilotOnly = aiApplyEnrollmentSql("q");
  expect(pilotOnly).toContain("q.application_id = ANY");
  expect(pilotOnly).not.toContain("ai:manual:");
  expect(aiApplyQueueEnrollmentSql("q")).toContain(`${pilotOnly} OR q.idempotency_key LIKE 'ai:manual:%'`);
});

it("keeps manually marked rows blocked when the global AI Apply queue switch is off", () => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
  expect(aiApplyQueueEnrollmentSql("q")).toBe("FALSE");
});
