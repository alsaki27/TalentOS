import { afterEach, describe, expect, it, vi } from "vitest";
import { aiApplyEnrollmentSql, isAiApplyEnrolled } from "@/server/services/aiApplyEnrollment";

const candidate = "11111111-abcd-4111-8111-111111111111";
const ticket = "22222222-abcd-4222-8222-222222222222";
function configure() {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
  vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
  vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",candidate.toUpperCase());
  vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS",ticket);
}
describe("server-side AI Apply enrollment", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires both stored identifiers and supports a whole-candidate pilot when ticket limits are omitted", () => {
    configure();
    expect(isAiApplyEnrolled(candidate,ticket)).toBe(true);
    expect(isAiApplyEnrolled(ticket,ticket)).toBe(false);
    expect(isAiApplyEnrolled(candidate,candidate)).toBe(false);
    expect(aiApplyEnrollmentSql("q")).toContain("q.application_id = ANY");
    expect(aiApplyEnrollmentSql("changed")).toContain("changed.id = ANY");
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS",undefined);
    expect(isAiApplyEnrolled(candidate,candidate)).toBe(true);
  });
  it("fails closed on missing scope and malformed or empty lists; only an explicit all rollout admits all tickets", () => {
    configure();
    for (const [key,value] of [
      ["AI_APPLY_PILOT_APPLICATION_IDS",""],["AI_APPLY_PILOT_CANDIDATE_IDS",candidate+",*"],
      ["AI_APPLY_PILOT_APPLICATION_IDS",ticket+",bad"],["AI_APPLY_ROLLOUT",undefined],
      ["AI_APPLY_ROLLOUT","off"],["AI_APPLY_ROLLOUT","typo"],["BROWSER_WORKER_QUEUE_ENABLED","false"],
    ] as const) {
      configure(); vi.stubEnv(key,value);
      expect(aiApplyEnrollmentSql("a")).toBe("FALSE");
      expect(isAiApplyEnrolled(candidate,ticket)).toBe(false);
    }
    configure(); vi.stubEnv("AI_APPLY_ROLLOUT","all");
    expect(isAiApplyEnrolled(ticket,candidate)).toBe(true);
    expect(aiApplyEnrollmentSql("r")).toBe("TRUE");
  });
});
