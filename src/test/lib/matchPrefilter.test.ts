import { describe, expect, it } from "vitest";
import { documentedYears, minimumYears, prefilterReason } from "@/lib/matchPrefilter";
import { evidenceLines, quoteLines } from "@/lib/evidenceLines";

const now = new Date("2026-12-28T00:00:00Z");
const junior = ["CAD technician, Jan 2024 - Present. Drafted fiber plans."];
const check = (title: string, description = "Prepare drawings.", roles = "CAD drafter", resumes = junior) =>
  prefilterReason({ title, description, resumes, roles, now });

describe("prefilter", () => {
  it("drops only the obvious misfits", () => {
    expect(check("Registered Nurse")).toBe("Wrong kind of role.");
    expect(check("Senior Civil Designer")).toBe("Too senior.");
    expect(check("Civil Designer", "A minimum of 8 years of drafting is required.")).toBe("Asks for far more experience.");
  });
  it("passes anything unclear to the AI", () => {
    expect(check("Project Coordinator")).toBeNull();
    expect(check("Electrical Designer")).toBeNull();
    expect(check("Civil Designer", "3 years required.")).toBeNull();
    expect(check("Civil Designer", "8 years preferred.")).toBeNull();
    expect(check("Senior Civil Designer", "x", "CAD", ["No dates here."])).toBeNull();
    expect(check("Registered Nurse", "x", "Generalist")).toBeNull();
  });
  it("reads dates and minimums", () => {
    expect(documentedYears("Intern 05/2021 - 08/2021. Engineer Mar 2022 – Present", now)).toBe(5);
    expect(minimumYears("Requires 5+ years. Must have 2 years of AutoCAD.")).toBe(2);
  });
});

describe("evidence lines", () => {
  it("keeps every line between 20 and 300 characters and maps numbers back", () => {
    const lines = evidenceLines(`Duties\nPrepare construction drawings for permits. ${"word ".repeat(100)}`);
    expect(lines.every((line) => line.length >= 20 && line.length <= 300)).toBe(true);
    const answer = JSON.stringify({ assessment: { requirements: [{ requirement: "a", assessment: "met", jd_line: 1, resume_line: 99 }] } });
    expect(JSON.parse(quoteLines(answer, lines, [])).assessment.requirements[0]).toMatchObject({ jd_quote: lines[0], resume_quote: "" });
  });
});
