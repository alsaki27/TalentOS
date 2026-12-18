import { describe, expect, it } from "vitest";
import { guardFormNavigator, parseFormNavigatorOutput, type FormNavigatorInput, type FormNavigatorOutput } from "@/lib/ai/ai-apply-agents/formNavigator";
import { parsePageModel } from "@/server/services/aiApplyAgents/formNavigatorService";
import { buildFormNavigatorUserText } from "@/lib/ai/ai-apply-agents/formNavigator";

const FACT = "11111111-1111-4111-8111-111111111111";

it.each([["Highest degree completed","Degree"],["How many years have you used Revit professionally?","Skills"],
  ["How many years have you used Revit professionally?","Years of professional experience using Civil 3D"]])(
  "requires evidence matching the full scope of %s", (label,question) => {
    const page: FormNavigatorInput = {stepHeadings:[],controls:[{controlId:"x",role:"text",required:true,label,options:[],nearText:"",currentValueKind:"empty"}],
      approvedFacts:[{factId:FACT,question}]};
    expect(JSON.parse(buildFormNavigatorUserText(page)).mustStop).toEqual(["x"]);
    expect(guardFormNavigator({actions:[{type:"fill_fact",factId:FACT,controlId:"x"}],reason:"match",confidence:1},page,.95))
      .toMatchObject({actions:[{type:"stop",controlId:"x"}],reason:"no_match"});
  });
const input: FormNavigatorInput = {
  stepHeadings: ["Experience"],
  controls: [
    { controlId: "full-name", role: "input", label: "Legal name", required: true, options: [], currentValueKind: "empty", nearText: "" },
    { controlId: "continue", role: "button", label: "Continue", required: false, options: [], currentValueKind: "empty", nearText: "" },
    { controlId: "work-auth", role: "select", label: "Authorization", required: true, options: ["Authorized", "Needs sponsorship"], currentValueKind: "empty", nearText: "" },
    { controlId: "resume", role: "file", label: "Upload resume", required: true, options: [], currentValueKind: "empty", nearText: "" },
  ],
  approvedFacts: [{ factId: FACT, question: "What is your legal name?" }],
};
const output = (actions: FormNavigatorOutput["actions"]): FormNavigatorOutput => ({ actions, reason: "known_controls", confidence: 0.96 });

describe("form navigator proposal guard", () => {
  it("allows fact pointers, exact select values, résumé upload labels, and safe continue", () => {
    const result = guardFormNavigator(output([
      { type: "fill_fact", controlId: "full-name", factId: FACT },
      { type: "select_option", controlId: "work-auth", option: "Authorized" },
      { type: "upload_resume", controlId: "resume" },
      { type: "click_continue", controlId: "continue" },
    ]), input);
    expect(result).toMatchObject({ confidence: 0.96 });
    expect((result as FormNavigatorOutput).actions).toHaveLength(4);
  });

  it.each(["Submit", "Apply now", "Send application", "Finish", "Confirm and continue"])(
    "rejects submit-like controls labeled %s", (label) => {
      const changed = { ...input, controls: input.controls.map((control) => control.controlId === "continue" ? { ...control, label } : control) };
      expect(guardFormNavigator(output([{ type: "click_continue", controlId: "continue" }]), changed))
        .toEqual({ reject: "submit_control_denied" });
    },
  );

  it("rejects unknown facts, unsupported options, duplicate controls, and free-text", () => {
    expect(guardFormNavigator(output([{ type: "fill_fact", controlId: "full-name", factId: "unknown" }]), input))
      .toEqual({ reject: "fact_fill_not_allowed" });
    expect(guardFormNavigator(output([{ type: "select_option", controlId: "work-auth", option: "Maybe" }]), input))
      .toEqual({ reject: "option_not_reported" });
    expect(guardFormNavigator(output([
      { type: "click_continue", controlId: "continue" }, { type: "stop", controlId: "continue" },
    ]), input)).toEqual({ reject: "unknown_or_duplicate_control" });
  });

  it("rejects free-text payloads and oversized action plans", () => {
    expect(parseFormNavigatorOutput(JSON.stringify({ actions: [{ type: "fill_text", controlId: "full-name", value: "Saki" }], reason: "x", confidence: 1 })))
      .toEqual({ error: "invalid_action" });
    expect(parseFormNavigatorOutput(JSON.stringify({ actions: Array(13).fill({ type: "stop", controlId: "continue" }), reason: "x", confidence: 1 })))
      .toEqual({ error: "invalid_shape" });
  });

  it("accepts only redacted page-model shapes and strips candidate contact data", () => {
    const parsed = parsePageModel({
      stepHeadings: ["Contact test@example.invalid"],
      controls: [{ controlId: "email", role: "email", label: "Email test@example.invalid", required: true,
        currentValueKind: "empty", nearText: "Call 555-222-0100" }],
      approvedFacts: [{ factId: FACT, question: "Email address?" }],
    });
    expect(parsed.controls[0].label).not.toContain("test@example.invalid");
    expect(parsed.controls[0].nearText).not.toContain("555-222-0100");
    expect(() => parsePageModel({ ...input, controls: [{ ...input.controls[0], value: "candidate value" }] }))
      .toThrow("Invalid control model");
  });
});
