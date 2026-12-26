import { describe, expect, it } from "vitest";
import { buildTailoringEdits } from "@/lib/ai/application-agents/resumeTailoring";

const focus = (summary: string, posting: string) =>
  buildTailoringEdits(summary, [], [], posting).find(edit => edit.id === "summary-focus")?.text ?? summary;

describe("moving the relevant sentence of a summary first", () => {
  it.each([
    "Engineer with an M.S. Civil Engineering degree and AutoCAD drafting experience.",
    "Holds a Ph.D. Structural focus with AutoCAD drafting experience.",
    "Worked at Acme Inc. Drafting group using AutoCAD drawings.",
    "Studied under Dr. Lee on AutoCAD drawings.",
  ])("never splits inside an abbreviation: %s", summary => {
    expect(focus(summary, "AutoCAD drafting drawings required.")).toBe(summary);
  });

  it("still moves a whole sentence and keeps each one intact", () => {
    expect(focus("Graduate with an M.S. Civil Engineering degree. Produces AutoCAD drawings.", "AutoCAD drawings required."))
      .toBe("Produces AutoCAD drawings. Graduate with an M.S. Civil Engineering degree.");
  });
});
