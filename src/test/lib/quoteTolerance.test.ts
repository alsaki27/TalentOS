import { describe, expect, it } from "vitest";
import { parseScheduledAssessment } from "@/lib/scheduledMatchQuality";

const description = "Design drainage systems for roads. Prepare AutoCAD drawings for permits. Coordinate field surveys with crews.";
const resume = "• Designed drainage systems — for county roads.\n• Prepared AutoCAD drawings for permit sets.\n• Coordinated field surveys with 3 crews.";
const assessment = (resumeQuote: string) => ({ role_fit: "aligned", seniority_fit: "aligned", experience_fit: "not_stated", preferences_fit: "compatible",
  requirements: ["Design drainage systems for roads", "Prepare AutoCAD drawings for permits", "Coordinate field surveys with crews"].map((jd, i) => ({
    requirement: `r${i}`, assessment: "met", jd_quote: jd,
    resume_quote: [resumeQuote, "Prepared AutoCAD drawings for permit sets", "Coordinated field surveys with 3 crews"][i] })) });

describe("evidence quotes", () => {
  it("accepts a quote whose punctuation was tidied", () => {
    expect(() => parseScheduledAssessment(assessment("Designed drainage systems for county roads"), description, resume)).not.toThrow();
  });
  it("never counts words that are not in the resume", () => {
    expect(parseScheduledAssessment(assessment("Designed stormwater systems for county roads"), description, resume).requirements[0])
      .toMatchObject({ assessment: "unknown", resume_quote: "" });
  });
});
