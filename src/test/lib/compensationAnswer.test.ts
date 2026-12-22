import { describe, expect, it } from "vitest";
import { compensationAnswerIssue, compensationPeriodRequested } from "@/lib/compensationAnswer";
import { completeCompensationPeriod } from "@/lib/compensationPeriod";

const prompt = "What is your ideal compensation? Please state whether the figure is hourly or annual.";

describe("approved compensation periods", () => {
  it("uses the intact matching approved range to complete its period without guessing amounts or currency", () => {
    const source = { question: "After reading the job description for this role, what are your salary expectations?",
      value: "$70,000 to $100,000 per year" };
    expect(completeCompensationPeriod(prompt, "$70000 - $100000", [source])).toBe(source);
    for (const value of ["$70,000 to $110,000 per year", "USD 70,000 to 100,000 per year", "$70,000 per year",
      "$70,000 to $100,000 monthly", "Negotiable", null]) {
      expect(completeCompensationPeriod(prompt, "$70000 - $100000", [{ ...source, value }])).toBeUndefined();
    }
    expect(completeCompensationPeriod(prompt, "$70000 - $100000", [source, { ...source, value: "$70000-$100000 hourly" }]))
      .toBeUndefined();
    expect(completeCompensationPeriod(prompt, "$70000 - $100000", [{ ...source, question: "What was your previous salary?" }]))
      .toBeUndefined();
  });
  it("requires the period requested by the employer without assigning one to a range", () => {
    expect(compensationPeriodRequested(prompt)).toBe(true);
    expect(compensationAnswerIssue(prompt, "$70000 - $100000")).toContain("Specify whether");
    expect(compensationAnswerIssue(prompt, 70000)).toContain("Specify whether");
    expect(compensationAnswerIssue(prompt, "$70,000 - $100,000 annual")).toBeUndefined();
    expect(compensationAnswerIssue(prompt, "$35 hourly")).toBeUndefined();
    expect(compensationAnswerIssue(prompt, "$7000 monthly")).toContain("period differs");
    expect(compensationAnswerIssue(prompt, "Negotiable")).toBeUndefined();
  });

  it("does not convert hourly and annual figures or impose compensation rules on other answers", () => {
    expect(compensationAnswerIssue("Expected annual salary (USD)", "$50 hourly")).toContain("period differs");
    expect(compensationAnswerIssue("Expected annual salary (USD)", 90000)).toBeUndefined();
    expect(compensationAnswerIssue(prompt, "$50 hourly to $100000 annual")).toContain("one compensation period");
    expect(compensationAnswerIssue("How many hours or years have you worked?", "5")).toBeUndefined();
  });
});
