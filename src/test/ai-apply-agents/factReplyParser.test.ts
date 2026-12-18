import { describe, expect, it } from "vitest";
import {
  canAutoApproveFactReply,
  guardFactReply,
  parseFactReply,
  stripQuotedReplyHistory,
  type FactReplyInput,
  type FactReplyOutput,
} from "@/lib/ai/ai-apply-agents/factReplyParser";

const input: FactReplyInput = {
  threadMatchedBySystem: true,
  candidateMatchedBySystem: true,
  replyText: "Yes, I am authorized to work in the United States without sponsorship. I can start on March 1.",
  questions: [
    { questionKey: "work_auth", valueKind: "option", displayQuestion: "Are you authorized?", options: ["Yes", "No"] },
    { questionKey: "start_date", valueKind: "text", displayQuestion: "When can you start?" },
  ],
};

const output: FactReplyOutput = {
  answers: [
    { questionKey: "work_auth", value: "Yes", valueKind: "option", quote: "Yes, I am authorized", confidence: 0.98 },
    { questionKey: "start_date", value: "March 1", valueKind: "text", quote: "I can start on March 1", confidence: 0.96 },
  ],
  unanswered: [],
};

describe("candidate email fact reply parser", () => {
  it("requires deterministic thread and candidate matching before any parsing", () => {
    expect(guardFactReply(output, { ...input, threadMatchedBySystem: false })).toEqual({ reject: "unmatched_thread" });
    expect(guardFactReply(output, { ...input, candidateMatchedBySystem: false })).toEqual({ reject: "candidate_mismatch" });
  });

  it("accepts answers only when their exact quotes occur in the stripped reply", () => {
    expect(guardFactReply(output, input)).toEqual(output);
    expect(guardFactReply({ ...output, answers: [{ ...output.answers[0], quote: "They answered yes" }] }, input))
      .toEqual({ reject: "quote_not_in_reply" });
  });

  it("requires option values to exactly match the supplied options", () => {
    expect(guardFactReply({ ...output, answers: [{ ...output.answers[0], value: "Yes, definitely" }] }, input))
      .toEqual({ reject: "option_not_reported" });
    expect(canAutoApproveFactReply(output.answers[0], input.questions[0], 0.95)).toBe(true);
    expect(canAutoApproveFactReply(output.answers[1], input.questions[1], 0.95)).toBe(false);
    expect(canAutoApproveFactReply(output.answers[0], input.questions[0], 0.99)).toBe(false);
  });

  it("requires each pending key to be answered once or explicitly unanswered", () => {
    expect(guardFactReply({ ...output, unanswered: ["work_auth"] }, input))
      .toEqual({ reject: "duplicate_answer_status" });
    expect(guardFactReply({ ...output, answers: [output.answers[0]], unanswered: [] }, input))
      .toEqual({ reject: "missing_question_status" });
  });

  it("accepts a reply that explicitly leaves every pending question unanswered", () => {
    const unanswered = { answers:[],unanswered:["work_auth","start_date"] };
    expect(parseFactReply(JSON.stringify(unanswered))).toEqual(unanswered);
    expect(guardFactReply(unanswered, { ...input,replyText:"I am not sure yet." })).toEqual(unanswered);
  });

  it("parses strict JSON and strips quoted history before the model input", () => {
    expect(parseFactReply("{}" )).toEqual({ error: "invalid_shape" });
    const raw = "I can start May 1.\n\nOn Tuesday, someone wrote:\n> I can start April 1.\n> Are you authorized?";
    expect(stripQuotedReplyHistory(raw)).toBe("I can start May 1.");
    expect(parseFactReply(JSON.stringify(output))).toEqual(output);
  });
});
