import { describe, expect, it } from "vitest";
import { employerSpecificQuestion, motivationQuestion, writtenAnswerIssue } from "@/lib/writtenAnswer";

describe("written application answers", () => {
  it.each([
    ["What interested you in Example and/or this position?", "Lol"], ["Why Example?", "dream"],
    ["Why do you want to work here?", "good company"], ["Describe a project you are proud of.", "asdf"],
    ["Anything else?", "hahaha"], ["Anything else?", "xxx"], ["Anything else?", "lorem ipsum dolor sit amet"],
  ])("refuses a junk answer to %s", (question, answer) => {
    expect(writtenAnswerIssue(question, answer)).toBeTruthy();
  });

  it.each([
    ["Why do you want to work here?", "I want to design the power systems your team is building."],
    ["Anything else?", "None"], ["Anything else?", "N/A"], ["School", "LSU"], ["City", "Lola"], ["GPA", "3.33"],
    ["Pronouns", "he/him"], ["Rating", "***"], ["Are you interested?", true], ["Years", 4],
    ["Why did you leave your last job?", "Relocation"], ["Why are you not eligible?", "Not applicable"],
  ])("accepts an ordinary answer to %s", (question, answer) => {
    expect(writtenAnswerIssue(question, answer)).toBeUndefined();
  });

  it("knows which questions are about one employer", () => {
    for (const question of ["Why do you want to work here?", "What excites you about this role?", "Reason for applying",
      "Why are you interested in joining our team?"]) expect(employerSpecificQuestion(question)).toBe(true);
    for (const question of ["Why Example?", "Why are you interested in Example Labs?", "Are you authorized to work here?",
      "How did you hear about this job?"]) expect(employerSpecificQuestion(question)).toBe(false);
    expect(motivationQuestion("Why are you interested in Example Labs?")).toBe(true);
  });
});
