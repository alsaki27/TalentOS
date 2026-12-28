import { describe, expect, it } from "vitest";
import { canMoveMuseStage, museInstructions, museNumberFromName, museTicketState } from "@/lib/museQueue";

describe("Muse queue rules", () => {
  it("reads the Muse number from the three staff logins only", () => {
    expect(["MUSE1", "Muse 2", "Muse 3"].map(museNumberFromName)).toEqual([1, 2, 3]);
    expect(["Muse 4", "Amuse 1", "Skarion", ""].map(museNumberFromName)).toEqual([null, null, null, null]);
  });

  it("only lets an approved ticket into the Muse queue, and never skips to it", () => {
    expect(canMoveMuseStage("ready_for_application", "ready_for_muse")).toBe(true);
    expect(canMoveMuseStage("ready_for_muse", "grunter_apply")).toBe(true);
    expect(canMoveMuseStage("grunter_apply", "ready_for_muse")).toBe(true);
    expect(canMoveMuseStage("grunter_apply", "ready_for_application")).toBe(true);
    for (const from of ["in_ai_pipeline", "ready_for_review", "applied", null]) {
      expect(canMoveMuseStage(from, "ready_for_muse")).toBe(false);
    }
    expect(canMoveMuseStage("ready_for_application", "grunter_apply")).toBe(false);
  });

  it("holds a ticket while any question is unanswered", () => {
    const q = (answer: string | null) => ({ id: "1", question: "q", askedAt: "", answer, answeredBy: null, answeredAt: null });
    expect(museTicketState({ questions: [] })).toBe("waiting");
    expect(museTicketState({ questions: [q("yes"), q(null)] })).toBe("needs_answer");
    expect(museTicketState({ questions: [q("yes")] })).toBe("answered");
  });

  it("points the lead Muse at the queue and tells it to claim", () => {
    const text = museInstructions("https://talent.example");
    expect(text).toContain("https://talent.example/ai-apply-queue/muse.");
    expect(text).toContain("Claim for");
  });
});
