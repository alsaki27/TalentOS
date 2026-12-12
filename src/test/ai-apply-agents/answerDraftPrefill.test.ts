import { describe, expect, it } from "vitest";
import { canSaveAiApplyAnswerDraft, parseAiApplyAnswerDraftPrefill } from "@/lib/aiApplyAnswerDraft";

const payload = {
  question: "Have you used CAD software?",
  proposedValue: "Yes, I used CAD software in coursework.",
  valueKind: "text",
  sources: [{ type: "fact", ref: "fact-1", quote: "CAD coursework" }],
  needsCandidate: false,
  confidence: 0.95,
};

describe("answer drafter form prefill", () => {
  it("opens only a current pending question with bounded cited evidence", () => {
    expect(parseAiApplyAnswerDraftPrefill("suggestion-1", payload, [payload.question])).toEqual({
      id: "suggestion-1", question: payload.question, proposedValue: payload.proposedValue,
      valueKind: "text", needsCandidate: false, sources: payload.sources,
    });
    expect(parseAiApplyAnswerDraftPrefill("suggestion-1", payload, ["Different question"])).toBeNull();
    expect(parseAiApplyAnswerDraftPrefill("suggestion-1", { ...payload, sources: [] }, [payload.question])).toBeNull();
  });

  it("requires AE-recorded candidate confirmation for drafts that need it", () => {
    expect(canSaveAiApplyAnswerDraft(false, false)).toBe(true);
    expect(canSaveAiApplyAnswerDraft(true, false)).toBe(false);
    expect(canSaveAiApplyAnswerDraft(true, true)).toBe(true);
  });
});
