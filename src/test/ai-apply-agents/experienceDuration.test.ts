import { describe, expect, it } from "vitest";
import { convertExperience, matchedDuration } from "@/lib/ai/ai-apply-agents/experienceDuration";
import { guardAnswerMatches, parseAnswerMatcherOutput, type AnswerMatcherFact } from "@/lib/ai/ai-apply-agents/answerMatcher";

const years = "Years of professional experience using Civil 3D";
const months = "How many months have you used Civil 3D professionally?";
const source: AnswerMatcherFact = { id: "civil", question: years, value: 2.5, valueKind: "decimal", revision: 2 };
const noMatch = { question: months, factId: null, globalAnswerId: null, sameMeaning: false, confidence: 0.99, reason: "Different units." };
function guard(question: string, facts: AnswerMatcherFact[], id: string | null = source.id, options?: string[]) {
  return guardAnswerMatches({ matches: [{ ...noMatch, question, factId: id, sameMeaning: id !== null }] },
    { questions: [{ question, options }], facts, globalAnswers: [] });
}

describe("verified experience duration conversion", () => {
  it.each([null, source.id])("computes only a local value with original proof when the model returned %s", id => {
    expect(guard(months, [source], id)).toMatchObject({ matches: [{ factId: source.id, confidence: 1,
      sameMeaning: true, convertedValue: 30, convertedUnit: "months" }] });
    expect(guard(years, [{ ...source, question: months, value: 18, valueKind: "integer" }], id))
      .toMatchObject({ matches: [{ factId: source.id, sameMeaning: true, convertedValue: 1.5, convertedUnit: "years" }] });
  });

  it("does not accept arithmetic, changed proof or new IDs from a model", () => {
    expect(guardAnswerMatches({ matches: [{ ...noMatch, sameMeaning: true, globalAnswerId: "shared" }] },
      { questions: [{ question: months }], facts: [], globalAnswers: [{ id: "shared", question: months, valueKind: "integer" }] }))
      .toEqual({ reject: "global_answer_not_allowed" });
    expect(parseAnswerMatcherOutput(JSON.stringify({ matches: [{ ...noMatch, convertedValue: 999 }] }))).toHaveProperty("error");
    expect(guard(months, [source], "invented")).toHaveProperty("reject");
    expect(guard(months, [source, { ...source, question: "Years of experience with C++" }])).toHaveProperty("reject");
    expect(guard("Civil 3D (weeks)", [{ ...source, question: "Civil 3D (months)" }]))
      .toMatchObject({ matches: [{ sameMeaning: false, factId: null }] });
    expect(guard("How many weeks of notice do you need to give?", [{ ...source, question: "Notice period (weeks)" }]))
      .toMatchObject({ matches: [{ sameMeaning: true, factId: source.id }] });
    expect(guard(months, [source, { ...source, id: "second", value: 3 }])).toMatchObject({ matches: [{ sameMeaning: false, factId: null }] });
    expect(guard(months, [source, { ...source, id: "other", question: months, value: 20 }], null))
      .toMatchObject({ matches: [{ sameMeaning: false, factId: null }] });
  });

  it("accepts only an exact, unique numeric option", () => {
    expect(guard(months, [source], null, ["2.5", "30"])).toMatchObject({ matches: [{ convertedValue: 30 }] });
    for (const choices of [["2.5", "30+"], ["30", "30 "], ["0-30", "31-60"]]) {
      expect(guard(months, [source], source.id, choices)).toMatchObject({ matches: [{ sameMeaning: false }] });
    }
  });

  it.each([
    "How many years have you supervised Civil 3D users?",
    "How many months have you used Civil 3D?",
    "How many weeks have you used Civil 3D professionally?",
    "How many months have you used Civil 3D on commercial projects professionally?",
    "How many months have you used Civil 3D and AutoCAD professionally?",
    "Months of professional experience with Civil 3D within the past 5 years",
    "Months of professional experience using AutoCAD",
    "Total months of professional experience",
    "Do you have 24 months of Civil 3D experience?",
  ])("does not transfer experience to %s", question => {
    expect(guard(question, [source])).toMatchObject({ matches: [{ sameMeaning: false, factId: null }] });
  });

  it("preserves tool names, qualifiers, zero and exact quarters", () => {
    expect(convertExperience("C++ experience in years", "How many months have you used C++?", "1.25 years")).toBe(15);
    expect(convertExperience("C++ experience in years", "How many months have you used C?", 1.25)).toBeUndefined();
    expect(convertExperience("Months of experience using OpenRoads on highway projects",
      "Years of experience using OpenRoads on highway projects", "27 months")).toBe(2.25);
    expect(convertExperience(years, months, 0)).toBe(0);
  });

  it("never rounds, extracts ranges, or substitutes unsupported units", () => {
    for (const invalid of ["2.5 months", "2.5 years 4 months", "2+", "2-5", "2.49", "2.500001", -1, true, 101, "", "2e0", "about 2"]) {
      expect(matchedDuration(months, { ...source, value: invalid }, [source])).toBeNull();
    }
    for (const n of [1, 2, 5, 10, 13, 17, 23, 25.5]) {
      expect(convertExperience(months, years, n)).toBeUndefined();
    }
  });
});
