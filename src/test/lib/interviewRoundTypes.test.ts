import { describe, expect, it } from "vitest";
import { parsePreparationFields } from "@/server/services/interviewStageFields";
import { numberInterviewStagesByType, sortInterviewStages } from "@/lib/applicationInterviewPreparation";
import { countApplicationStatusRows } from "@/lib/applicationDisplayStatus";

describe("screening and interview rounds", () => {
  it("saves both round types, blank duration, and valid notes", () => {
    expect(parsePreparationFields({ roundType: "screening", roundName: "Recruiter call", durationMinutes: null })).toMatchObject({
      round_type: "screening", round_name: "Recruiter call", duration_minutes: null,
    });
    expect(parsePreparationFields({ roundType: "interview" }).round_type).toBe("interview");
    expect(() => parsePreparationFields({ roundType: "invalid" })).toThrow();
  });
  it("shows the closest upcoming round, then recent past rounds, then undated rounds", () => {
    const stages = [
      { round_number: 1, scheduled_at: null },
      { round_number: 2, scheduled_at: "2026-11-01T12:00:00Z" },
      { round_number: 3, scheduled_at: "2026-12-15T12:00:00Z" },
      { round_number: 4, scheduled_at: "2026-12-03T12:00:00Z" },
    ];
    expect(sortInterviewStages(stages, Date.parse("2026-12-01T12:00:00Z")).map(s => s.round_number)).toEqual([4,3,2,1]);
    expect(stages[0].round_number).toBe(1);
  });
  it("numbers each round type independently, including after a type edit or removal", () => {
    const stages = [
      { id: "interview-two", round_number: 4, round_type: "interview" as const },
      { id: "screening-one", round_number: 1, round_type: "screening" as const },
      { id: "interview-one", round_number: 2, round_type: "interview" as const },
      { id: "screening-two", round_number: 3, round_type: "screening" as const },
    ];
    expect(numberInterviewStagesByType(stages).map(({ id, type_round_number }) => [id, type_round_number])).toEqual([
      ["interview-two", 2], ["screening-one", 1], ["interview-one", 1], ["screening-two", 2],
    ]);
    const edited = stages.map((stage) => stage.id === "screening-two" ? { ...stage, round_type: "interview" as const } : stage);
    expect(numberInterviewStagesByType(edited).map(({ id, type_round_number }) => [id, type_round_number])).toEqual([
      ["interview-two", 3], ["screening-one", 1], ["interview-one", 1], ["screening-two", 2],
    ]);
    expect(numberInterviewStagesByType(stages.filter((stage) => stage.id !== "screening-one"))
      .find((stage) => stage.id === "screening-two")?.type_round_number).toBe(1);
    expect(stages[0].round_number).toBe(4);
  });
  it("counts screening and direct outcomes and removes mistaken entries corrected back to Applied", () => {
    for (const status of ["replied", "screening", "interview", "offer", "rejected", "withdrawn"]) {
      const row = { status, application_stage: status, has_active_interview: true };
      expect(countApplicationStatusRows([row]).Interview).toBe(1);
      expect(countApplicationStatusRows([{ ...row, status: "applied", application_stage: "interview" }]).Interview).toBe(0);
    }
  });
});
