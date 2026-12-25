import { isExcludedLinkedInOrIndeedHost } from "./excludedPortals";

// The model can rank only predefined recovery steps. It never receives job
// URLs, applicant values, browser text, or executable browser instructions.
export const RECOVERY_STEPS = {
  check_destination: ["Destination Resolver", "Check that the application opens for this exact employer and job ID. Review the destination before retrying."],
  inspect_form: ["Form Navigator", "Inspect the visible form and its required controls. Verify the saved answer against the selected value before retrying."],
  check_attachment: ["Application Queue", "Check the approved queue PDF and its upload receipt. Keep the current résumé unless the ticket owner changes it."],
  check_browser: ["Lab PC", "Check the registered profile, open window and worker connection before one supervised retry."],
  check_step: ["Form Navigator", "Check the current application step and validation messages. Verify the draft before advancing."],
  check_access: ["AE assist", "Complete the sign-in or verification in the registered browser. Resume only when the site is ready."],
  escalate_repeat: ["Engineering", "This attempt repeated the same stop on the same posting. Compare the two attempts and fix the cause before retrying."],
  inspect_adapter: ["Engineering", "Capture a sanitized example of this control and verify the portal adapter before retrying."],
} as const;
export type RecoveryStep = keyof typeof RECOVERY_STEPS;
export interface RecoveryInput {
  reason: string;
  platform: string;
  repeated: boolean;
  choices: RecoveryStep[];
}
export interface RecoveryOutput { step: RecoveryStep; confidence: number }

const rules = new Map<string, RecoveryStep[]>([
  ...["ats_entry_navigation_required","posting_scope_unverified","posting_unavailable","unexpected_navigation","apply_control_missing"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["check_destination"]]),
  ...["unsupported_question_control","step_controls_changed","filled_value_not_verified","unsupported_advance_control"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["inspect_form","inspect_adapter"]]),
  ...["ats_form_unverified","employer_form_unverified","apply_controls_ambiguous","apply_open_failed"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["check_destination","inspect_form","inspect_adapter"]]),
  ...["step_validation_blocked","step_did_not_advance","unsupported_portal_step","paylocity_multistep_unverified"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["check_step","inspect_adapter"]]),
  ["portal_discovery_only", ["check_destination","inspect_adapter"]],
  ...["chrome_connection_required","chrome_window_not_ready","chrome_profile_not_active","candidate_profile_busy","network_timeout"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["check_browser"]]),
  ...["resume_not_verified","resume_unavailable","unsupported_resume_step"]
    .map((reason): [string,RecoveryStep[]] => [reason, ["check_attachment"]]),
]);
const families = ["paylocity.com","paycomonline.net","myworkdayjobs.com","myworkdaysite.com","greenhouse.io",
  "ashbyhq.com","lever.co","applicantstack.com","pinpointhq.com","jobvite.com","loxo.co","adp.com","breezy.hr","rippling.com"];

export function isRecoveryReason(reason: string) { return rules.has(reason); }

export function recoveryInput(reason: string, jobUrl: string, repeated: boolean): RecoveryInput | null {
  const options = rules.get(reason);
  if (!options) return null; // Missing answers, login and CAPTCHA have their own handlers.
  let url: URL;
  try { url = new URL(jobUrl); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || isExcludedLinkedInOrIndeedHost(url.hostname) ||
    /(^|\.)(?:linkedin\.com|indeed\.com|hiring\.cafe|hiringcafe\.com)$/.test(url.hostname)) return null;
  const domain = families.find(root => url.hostname === root || url.hostname.endsWith("." + root));
  const platform = domain?.startsWith("myworkday") ? "workday" : domain?.split(".")[0] ?? "other";
  let choices = options;
  if (repeated) choices = ["escalate_repeat"];
  else if (reason === "unsupported_portal_step" && platform === "paycom") choices = ["check_access"];
  else if (platform === "paylocity" && /^\/Recruiting\/Jobs\/Apply\/\d+\/?$/i.test(url.pathname) &&
      ["ats_form_unverified","paylocity_multistep_unverified"].includes(reason)) choices = ["check_step"];
  return { reason, platform, repeated, choices };
}

export function recoveryPayload(input: RecoveryInput, step: RecoveryStep) {
  const [owner, instruction] = RECOVERY_STEPS[step];
  return { step, owner, instruction, platform: input.platform, reason: input.reason, repeated: input.repeated };
}
export const recoverySchema = {
  type:"object", additionalProperties:false, required:["step","confidence"],
  properties:{step:{type:"string",enum:Object.keys(RECOVERY_STEPS)},confidence:{type:"number",minimum:0,maximum:1}},
};
export const RECOVERY_COORDINATOR_SYSTEM = "Choose one diagnostic step from choices for a stopped job application. Prefer checking the destination for posting or entry problems, inspect_form for values or controls, check_step for validation, and inspect_adapter for unsupported interactions. Express uncertainty with low confidence. Do not provide applicant data or actions. Return JSON only.";

export function parseRecovery(raw: string): RecoveryOutput | {error: string} {
  try {
    const value = JSON.parse(raw);
    if (value && Object.keys(value).length === 2 && typeof value.step === "string" &&
        Object.hasOwn(RECOVERY_STEPS,value.step) && Number.isFinite(value.confidence) &&
        value.confidence >= 0 && value.confidence <= 1) return {step:value.step,confidence:value.confidence};
  } catch { /* invalid proposals never become instructions */ }
  return {error:"invalid_recovery_plan"};
}
export function guardRecovery(output: RecoveryOutput, input: RecoveryInput) {
  return input.choices.includes(output.step) && Number.isFinite(output.confidence) &&
    output.confidence >= 0.85 && output.confidence <= 1 ? output : {reject:"unverified_recovery_step"};
}
