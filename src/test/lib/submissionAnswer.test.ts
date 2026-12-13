import { describe, expect, it } from "vitest";
import { fieldTypeLabel, submissionAnswer } from "@/lib/submissionAnswer";

function parse(field_type: string, answer: string, question = "Location") {
  return submissionAnswer({ id:"test", field_type, answer, question, field_key:"field" });
}

describe("submission answer presentation and approval", () => {
  it("uses the visible option label and preserves control distinctions", () => {
    expect(fieldTypeLabel("text")).toBe("Text box");
    expect(fieldTypeLabel("select-one")).toBe("Dropdown");
    expect(parse("text", "Dhaka").draft).toMatchObject({ valueKind:"text", value:"Dhaka" });
    expect(parse("select-one", '[{"text":"Dhaka","value":"dac"}]').draft)
      .toMatchObject({ valueKind:"option", value:"Dhaka", sourceRef:"submission-record:test" });
    expect(parse("select-multiple", '[{"text":"A","value":"1"},{"text":"B","value":"2"}]').draft?.value).toBe("A, B");
  });
  it("uses the radio group label and preserves an explicit false", () => {
    expect(parse("radio", '{"checked":true,"value":"on"}', "Relocate? — Yes").draft)
      .toMatchObject({ question:"Relocate?", value:"Yes" });
    expect(parse("checkbox", '{"checked":false,"value":"on"}').draft?.value).toBe(false);
  });
  it.each([
    ["radio", '{"checked":false,"value":"yes"}'], ["select-one", "not JSON"],
    ["select-one", '[{"text":"Choose one","value":""}]'], ["select-multiple", "[]"],
    ["text", "  "], ["date", "2026-02-30"], ["password", "sample"], ["text", "a".repeat(1501)],
  ])("does not permit an invalid %s answer", (field, value) => {
    expect(parse(field, value).draft).toBeNull();
  });
});
