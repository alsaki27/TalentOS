import { describe, expect, it } from "vitest";
import { buildBlockerTriageUserText, guardBlockerTriage, parseBlockerTriage, type BlockerTriageInput, type BlockerTriageOutput } from "@/lib/ai/ai-apply-agents/blockerTriage";

const input: BlockerTriageInput = {
  reasonCode: "unsupported_application_step",
  atsFamily: "greenhouse",
  portalOrigin: "https://jobs.example.invalid",
  stepIndex: 2,
  pageModel: { headings: ["Work history"], labels: ["Position"], buttons: ["Continue"], errors: [] },
  reasonMessage: "The worker found an unfamiliar control.",
};
const triage = (lane: BlockerTriageOutput["lane"]): BlockerTriageOutput => ({ lane, aeInstruction: "Review the safe next step.", confidence: 0.93 });

describe("blocker triage guards", () => {
  it("routes denied posting access to staff even when the model suggests retrying or closing", () => {
    for (const lane of ["retry","close_posting","close_duplicate","answer"] as const) {
      expect(guardBlockerTriage(triage(lane), {...input,reasonCode:"posting_access_denied",
        pageModel:{...input.pageModel,errors:["Posting closed","Access denied"]}}))
        .toMatchObject({lane:"browser_help",confidence:1,aeInstruction:expect.stringContaining("Wait for access")});
    }
  });
  it("keeps an unresolved popup with the AE even when the model suggests closing the application", () => {
    expect(guardBlockerTriage(triage("close_posting"), { ...input, reasonCode: "application_popup_blocked",
      pageModel: { ...input.pageModel, errors: ["Already applied. Posting closed."] } }))
      .toMatchObject({ lane: "browser_help", confidence: 1, aeInstruction: expect.stringContaining("popup") });
  });
  it("does not treat an unsupported control as a missing answer", () => {
    expect(guardBlockerTriage(triage("answer"), input)).toEqual({reject:"answer_request_not_verified"});
    expect(guardBlockerTriage(triage("answer"), {...input,reasonCode:"missing_required_answers"})).toMatchObject({lane:"answer"});
  });

  it.each(["missing_required_answers", "candidate_fact_missing", "missing_verified_contact"])(
    "routes %s to the answer desk even if the model recommends another action", reasonCode => {
      for (const lane of ["browser_help", "engineering", "retry", "close_duplicate", "close_posting", "answer"] as const) {
        const output = guardBlockerTriage({ ...triage(lane), aeInstruction:"Guess a number and submit." }, {
          ...input, reasonCode,
          pageModel: { ...input.pageModel, labels:["How many years of commercial Revit experience?"], errors:["Enter a whole number of years."] },
          reasonMessage: "The only approved duration covers Civil 3D.",
        });
        expect(output).toMatchObject({ lane:"answer",confidence:1,aeInstruction:expect.stringContaining("candidate") });
        expect(output).not.toHaveProperty("aeInstruction", "Guess a number and submit.");
      }
    });

  it.each(["Complete the CAPTCHA", "Enter the one-time verification code", "Sign in to continue", "Your session has expired", "Verify your email"])(
    "prioritizes visible browser challenges over a missing answer (%s)", message => {
      const result = guardBlockerTriage(triage("answer"), { ...input, reasonCode:"missing_required_answers",
        pageModel:{ ...input.pageModel, errors:[message] } });
      expect(result).toMatchObject({ lane:"browser_help",confidence:1 });
    });

  it("withholds conflicting closure and missing-answer suggestions", () => {
    expect(guardBlockerTriage(triage("answer"), { ...input, reasonCode:"missing_required_answers",
      pageModel:{ ...input.pageModel, errors:["You have already applied."] } }))
      .toEqual({reject:"conflicting_blocker_signals"});
  });
  it.each(["captcha_required", "human_verification_required", "employer_sign_in_required", "linkedin_sign_in_required", "account_creation_required", "email_verification_required", "mfa_required", "password_reset_required"])(
    "forces %s to browser help", (reasonCode) => {
      const guarded = guardBlockerTriage(triage("retry"), { ...input, reasonCode });
      expect(guarded).toMatchObject({ lane: "browser_help", confidence: 1 });
    },
  );

  it("allows posting closure only when the visible error proves it", () => {
    expect(guardBlockerTriage(triage("close_posting"), input)).toEqual({ reject: "close_posting_unverified" });
    const proven = guardBlockerTriage(triage("close_posting"), {
      ...input, pageModel: { ...input.pageModel, errors: ["This posting is no longer accepting applications."] },
    });
    expect(proven).toMatchObject({ lane: "close_posting" });
  });

  it("allows duplicate closure only when the visible error says already applied", () => {
    expect(guardBlockerTriage(triage("close_duplicate"), input)).toEqual({ reject: "close_duplicate_unverified" });
    expect(guardBlockerTriage(triage("close_duplicate"), {
      ...input, pageModel: { ...input.pageModel, errors: ["You have already applied"] },
    })).toMatchObject({ lane: "close_duplicate" });
  });

  it("restricts retries to explicit lease and network failures", () => {
    expect(guardBlockerTriage(triage("retry"), input)).toEqual({ reject: "retry_reason_not_allowlisted" });
    expect(guardBlockerTriage(triage("retry"), { ...input, reasonCode: "worker_lease_expired" })).toMatchObject({ lane: "retry" });
  });

  it("parses strict output and rejects unknown lanes or oversized instructions", () => {
    expect(parseBlockerTriage('{"lane":"submit","aeInstruction":"submit","confidence":1}')).toEqual({ error: "invalid_blocker_triage_output" });
    expect(parseBlockerTriage(JSON.stringify({ lane: "answer", aeInstruction: "x".repeat(301), confidence: 0.5 }))).toEqual({ error: "invalid_blocker_triage_output" });
    expect(parseBlockerTriage(JSON.stringify(triage("answer")))).toMatchObject({ lane: "answer" });
  });

  it("removes query strings from portal origins and caps page labels", () => {
    const serialized = buildBlockerTriageUserText({
      ...input,
      portalOrigin: "https://example.invalid/path" + "?" + "token" + "=" + "sample" + "#fragment",
      pageModel: { headings: ["h".repeat(500)], labels: [], buttons: [], errors: [] },
    });
    expect(serialized).not.toContain("token=sample");
    expect(serialized).not.toContain("#fragment");
    expect(serialized).toContain("h".repeat(240));
  });

  it("rejects AE instructions containing contact details or URLs", () => {
    expect(guardBlockerTriage({ ...triage("answer"), aeInstruction: "Email test@example.invalid" }, input))
      .toEqual({ reject: "instruction_contains_sensitive_data" });
  });
});
