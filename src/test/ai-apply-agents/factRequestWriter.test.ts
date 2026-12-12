import { describe, expect, it } from "vitest";
import { expectedFactRequestBody, guardFactRequestDraft, parseFactRequestDraft, type FactRequestInput, type FactRequestOutput } from "@/lib/ai/ai-apply-agents/factRequestWriter";

const input: FactRequestInput = {
  candidateFirstName: "Nina",
  agencySenderName: "Skarion Team",
  questions: [
    { questionKey: "work_auth", displayQuestion: "Are you authorized to work in the United States?", options: ["Yes", "No"] },
    { questionKey: "start_date", displayQuestion: "When could you start?" },
  ],
};

const draft: FactRequestOutput = {
  subject: "A few quick application questions",
  bodyText: expectedFactRequestBody(input),
  questions: input.questions,
};

describe("candidate fact request writer", () => {
  it("accepts a concise message containing each pending question verbatim", () => {
    expect(guardFactRequestDraft(draft, input)).toEqual(draft);
  });

  it("rejects missing or changed question wording and unknown question keys", () => {
    expect(guardFactRequestDraft({ ...draft, bodyText: "Hi Nina,\n\nAre you authorized to work?" }, input))
      .toEqual({ reject: "question_text_missing" });
    expect(guardFactRequestDraft({ ...draft, questions: [{ ...input.questions[0], questionKey: "unknown" }] }, input))
      .toEqual({ reject: "question_set_mismatch" });
  });

  it("rejects links, email addresses, phone numbers, extra candidate data, and long messages", () => {
    expect(guardFactRequestDraft({ ...draft, bodyText: draft.bodyText + " https://example.invalid" }, input))
      .toEqual({ reject: "link_not_allowed" });
    expect(guardFactRequestDraft({ ...draft, bodyText: draft.bodyText + "\nother@example.invalid" }, input))
      .toEqual({ reject: "contact_data_not_allowed" });
    expect(guardFactRequestDraft({ ...draft, bodyText: draft.bodyText + "\n555-222-0100" }, input))
      .toEqual({ reject: "contact_data_not_allowed" });
    expect(guardFactRequestDraft({ ...draft, bodyText: "x".repeat(1201) }, input))
      .toEqual({ reject: "message_too_long" });
  });

  it("refuses to include a sensitive portal field in a candidate email", () => {
    const sensitiveInput: FactRequestInput = { ...input,
      questions: [{ questionKey: "credential", displayQuestion: "What is the password for your employer account?" }] };
    const safeRefusal = { subject: "A few quick application questions",
      bodyText: "This request is withheld because the portal asks for a sensitive item. Please handle it directly with the employer.",
      questions: sensitiveInput.questions };
    expect(guardFactRequestDraft(safeRefusal, sensitiveInput)).toEqual({ reject: "sensitive_question_not_emailed" });
    expect(guardFactRequestDraft({ ...safeRefusal, bodyText: expectedFactRequestBody(sensitiveInput) }, sensitiveInput))
      .toEqual({ reject: "sensitive_question_not_emailed" });
  });

  it("parses strict JSON and rejects malformed or oversized outputs", () => {
    expect(parseFactRequestDraft("not json")).toEqual({ error: "invalid_json" });
    expect(parseFactRequestDraft(JSON.stringify({ ...draft, extra: true }))).toEqual({ error: "invalid_shape" });
    expect(parseFactRequestDraft(JSON.stringify(draft))).toEqual(draft);
  });
});
