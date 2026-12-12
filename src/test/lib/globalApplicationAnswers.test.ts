import { describe, expect, it } from "vitest";
import { isGlobalApplicationAnswerQuestion } from "@/lib/globalApplicationAnswers";

describe("global application answer eligibility", () => {
  it("allows ordinary exact question labels", () => {
    expect(isGlobalApplicationAnswerQuestion("What is the standard interview format?")).toBe(true);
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
    ]) expect(isGlobalApplicationAnswerQuestion(question)).toBe(false);
  });
});
