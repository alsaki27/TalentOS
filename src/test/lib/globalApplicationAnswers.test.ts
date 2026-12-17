import { describe, expect, it } from "vitest";
import { isGlobalApplicationAnswerQuestion } from "@/lib/globalApplicationAnswers";

describe("global application answer eligibility", () => {
  it("allows ordinary exact question labels", () => {
    expect(isGlobalApplicationAnswerQuestion("What is the standard interview format?")).toBe(true);
    expect(isGlobalApplicationAnswerQuestion("How many weeks is the internship?")).toBe(true);
  });

  it("blocks identity, eligibility, and other candidate-specific questions", () => {
    for (const question of [
      "What is your citizenship?",
      "Will you need visa sponsorship?",
      "Are you authorized to work in the US?",
      "What is your date of birth?",
      "Please state your disability status",
      "Have you previously applied here?",
      "What is your preferred interview format?",
      "When are you available to start?",
      "Can you work onsite?",
      "How many months have you used Civil 3D professionally?",
      "Months of professional experience using Civil 3D",
      "How many years have you supervised Civil 3D users?",
      "How many weeks of experience do you have using OpenRoads?",
    ]) expect(isGlobalApplicationAnswerQuestion(question)).toBe(false);
  });
});
