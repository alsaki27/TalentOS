// Freefall's stuck-step agent. The worker describes a technical stop in fixed
// codes and offers the recoveries that are safe at that moment. The model may
// only pick one of them. It never sees a question, an answer or an address, and
// no choice here can fill a field, pass a challenge or submit an application.
export const STUCK_PORTALS = ["greenhouse", "lever", "ashby", "workday"] as const;
// Workday saves a draft on the candidate's account, so its form is never opened again.
export const WORKDAY_REMEDIES = ["wait", "other_input", "stop"] as const;
// What a worker of the first contract may offer. Later workers send `X-TalentOS-Stuck-Steps: 2`.
export const STUCK_REMEDIES_V1 = ["wait", "restart", "stop"] as const;
export const STUCK_REMEDIES = ["wait", "refill", "other_input", "reattach", "reload", "restart", "stop"] as const;
export const STUCK_REASONS = ["step_controls_changed", "filled_value_not_verified", "unsupported_question_control",
  "final_review_not_verified", "resume_not_verified", "application_popup_blocked", "ats_form_unverified",
  "ats_submit_unverified", "step_validation_blocked", "ats_preparation_failed", "posting_unavailable"] as const;
const PHASES = ["opening", "before_fill", "filling", "attaching", "final_check"] as const;
export const STUCK_OUTCOMES = ["cleared", "same_stop", "other_stop", "unavailable", "not_run"] as const;

export type StuckRemedy = (typeof STUCK_REMEDIES)[number];
export interface StuckStop {
  reason: (typeof STUCK_REASONS)[number];
  phase: (typeof PHASES)[number];
  control: string;
  position: number;
  count: number;
  busy: boolean;
  popup: boolean;
  rendered: boolean;
}
export interface StuckReport { stop: StuckStop; remedy: StuckRemedy; source: "rule" | "agent"; outcome: (typeof STUCK_OUTCOMES)[number]; next?: string }
export interface StuckHistory { remedy: Exclude<StuckRemedy, "stop">; cleared: number; failed: number }
export interface StuckInput { portal: string; stop: StuckStop; choices: StuckRemedy[]; history: StuckHistory[]; board_history?: StuckHistory[] }
export interface StuckOutput { remedy: StuckRemedy; confidence: number }

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);
const exact = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const place = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 200;

function parseStop(value: unknown): StuckStop | null {
  if (!isRecord(value) || !exact(value, ["reason", "phase", "control", "position", "count", "busy", "popup", "rendered"]) ||
      !oneOf(STUCK_REASONS, value.reason) || !oneOf(PHASES, value.phase) ||
      typeof value.control !== "string" || !/^[a-z][a-z_-]{0,31}$/.test(value.control) ||
      !place(value.position) || !place(value.count) ||
      ![value.busy, value.popup, value.rendered].every(flag => typeof flag === "boolean")) return null;
  return value as unknown as StuckStop;
}

/** Where a claim finally stopped, for any reason and whether or not Freefall ran. Codes and numbers only. */
export interface StopSite {
  reason: string;
  phase: (typeof PHASES)[number];
  control: string;
  position: number;
  count: number;
  line: number;
  worker: string;
  asked: string[];
  /** The worker file that `line` is in, and the job site. Workers before them send neither. */
  file?: string;
  site?: string;
}

function parseStopSite(value: unknown): StopSite | null {
  if (!isRecord(value)) return null;
  const { file, site, ...base } = value;
  if ((file !== undefined && (typeof file !== "string" || !/^[a-z][a-z-]{0,39}$/.test(file))) ||
      (site !== undefined && (typeof site !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(site))) ||
      !exact(base, ["reason", "phase", "control", "position", "count", "line", "worker", "asked"]) ||
      typeof value.reason !== "string" || !/^[a-z][a-z_]{0,63}$/.test(value.reason) || !oneOf(PHASES, value.phase) ||
      typeof value.control !== "string" || !/^[a-z][a-z_-]{0,31}$/.test(value.control) ||
      !place(value.position) || !place(value.count) ||
      !Number.isSafeInteger(value.line) || (value.line as number) < 0 || (value.line as number) > 100000 ||
      typeof value.worker !== "string" || !/^[0-9][0-9A-Za-z.+-]{0,39}$/.test(value.worker) ||
      !Array.isArray(value.asked) || value.asked.length > 50 ||
      !value.asked.every(item => typeof item === "string" && /^[a-z][a-z_-]{0,31}:[0-9]{1,3}$/.test(item))) return null;
  return value as unknown as StopSite;
}

export type StuckRequest = { step: "advise"; stop: StuckStop; choices: StuckRemedy[] } | ({ step: "report" } & StuckReport) |
  { step: "observe"; stop: StopSite };

/** Null for anything outside the exact worker contract. */
export function parseStuckRequest(raw: unknown): StuckRequest | null {
  if (!isRecord(raw)) return null;
  if (raw.step === "observe") {
    const site = exact(raw, ["step", "stop"]) ? parseStopSite(raw.stop) : null;
    return site && { step: "observe", stop: site };
  }
  const stop = parseStop(raw.stop);
  if (!stop) return null;
  if (raw.step === "advise") {
    const { choices } = raw;
    if (!exact(raw, ["step", "stop", "choices"]) || !Array.isArray(choices) || choices.length < 2 ||
        !choices.every(item => oneOf(STUCK_REMEDIES, item)) || new Set(choices).size !== choices.length || !choices.includes("stop")) return null;
    return { step: "advise", stop, choices: choices as StuckRemedy[] };
  }
  const { next, ...rest } = raw;
  if (raw.step !== "report" || !exact(rest, ["step", "stop", "remedy", "source", "outcome"]) ||
      !oneOf(STUCK_REMEDIES, raw.remedy) || !oneOf(["rule", "agent"], raw.source) || !oneOf(STUCK_OUTCOMES, raw.outcome) ||
      (next !== undefined && !oneOf(STUCK_REASONS, next))) return null;
  return { step: "report", stop, remedy: raw.remedy, source: raw.source, outcome: raw.outcome, ...(next !== undefined && { next: next as string }) };
}

/** Earlier results settle a clear case without a model: this recovery keeps failing here. */
export function provenUseless(history: StuckHistory[], choices: StuckRemedy[]) {
  const open = choices.filter(choice => choice !== "stop");
  return open.length > 0 && open.every(choice => history.some(row => row.remedy === choice && row.cleared === 0 && row.failed >= 5));
}

export const STUCK_STEP_SYSTEM = [
  "A browser worker stopped while filling a job application form. Choose the recovery most likely to get it past a temporary page problem.",
  "wait: let the page finish and continue on the same form. restart: open the posting again and fill a fresh copy. stop: leave it to staff.",
  "Choose stop when the control itself looks unsupported, because trying again meets the same control.",
  "control is the kind of control, position its place on the form, rendered whether a list was showing options, busy whether the page said it was loading, popup whether a dialog was open.",
  "history counts how often each recovery worked before on the same kind of stop. Prefer what worked. Do not repeat what keeps failing.",
  "Choose only from choices. Give your confidence from 0 to 1. Return JSON only.",
].join(" ");

export const STUCK_STEP_SYSTEM_V2 = `A browser worker stopped while preparing a job application. Choose the recovery most likely to get it past a temporary page problem. You see fixed codes only, never the form's text.

wait: let the page finish, then continue on the same form.
refill: clear the one field that did not keep its approved value and enter the same value again.
other_input: operate the same control another way, by keyboard instead of pointer.
reattach: attach the approved resume again. Offered only when no file is attached.
reload: load the approved posting once more, before any field has been touched.
restart: open the posting again and fill a fresh copy.
stop: leave it to staff.

Prefer the smallest recovery that fits the stop. wait when busy is true or a popup is open. refill for a value that was not verified. other_input for a menu that showed its options (rendered is true) and still did not take the choice. restart only when a smaller recovery is not offered or has failed before at this kind of stop.

Choose stop when the control itself looks unsupported and other_input is not offered, because trying again meets the same control. Choose stop when history shows every offered recovery keeps failing here.

control is the kind of control, position its place on the form, count the number of controls, phase how far the worker had got.
history counts how often each recovery cleared this kind of stop on this portal in the last 30 days. board_history is the same for this employer's board alone. When board_history has three or more results for a recovery, trust it over history.

Choose only from choices. Give your confidence from 0 to 1. Return JSON only: {"remedy": "...", "confidence": 0.0}`;

/** Which prompt a second-contract worker gets, and every version the replay can compare. */
export const STUCK_STEP_PROMPTS = {
  // Replayed on 2026-12-25: v2 77 of 80, v1 40 of 80, no category lower.
  live: "freefall-stuck-step-v2",
  versions: { "freefall-stuck-step-v1": STUCK_STEP_SYSTEM, "freefall-stuck-step-v2": STUCK_STEP_SYSTEM_V2 } as Record<string, string>,
};

export const stuckStepSchema = (remedies: readonly StuckRemedy[]) => ({
  type: "object", additionalProperties: false, required: ["remedy", "confidence"],
  properties: { remedy: { type: "string", enum: [...remedies] }, confidence: { type: "number", minimum: 0, maximum: 1 } },
});

export function parseStuckOutput(raw: string): StuckOutput | { error: string } {
  try {
    const value = JSON.parse(raw);
    if (isRecord(value) && exact(value, ["remedy", "confidence"]) && oneOf(STUCK_REMEDIES, value.remedy) &&
        typeof value.confidence === "number" && value.confidence >= 0 && value.confidence <= 1)
      return { remedy: value.remedy, confidence: value.confidence };
  } catch { /* A malformed reply leaves the stop with staff. */ }
  return { error: "invalid_stuck_step" };
}

export function guardStuckOutput(output: StuckOutput, input: StuckInput): StuckOutput | { reject: string } {
  if (!input.choices.includes(output.remedy)) return { reject: "remedy_not_offered" };
  return output.confidence >= 0.6 ? output : { reject: "insufficient_confidence" };
}

export const LEARNED_VERSION = "freefall-learned-v1";
/** One recovery's past results for one kind of stop. */
export interface RemedyResults { remedy: string; cleared: number; decided: number }

/**
 * A recovery that keeps working needs no model: all of three or more results on
 * this employer's board, or nine in ten of twenty or more on the portal. The
 * board is the closer evidence, so a recovery that mostly fails there is never
 * chosen from portal-wide results.
 */
export function learnedRemedy(portal: RemedyResults[], board: RemedyResults[], choices: readonly StuckRemedy[]): StuckRemedy | null {
  const offered = choices.filter(choice => choice !== "stop");
  const best = (rows: RemedyResults[], passes: (row: RemedyResults) => boolean) => offered
    .flatMap(remedy => rows.filter(row => row.remedy === remedy && passes(row)).map(row => ({ remedy, row })))
    .sort((a, b) => b.row.cleared / b.row.decided - a.row.cleared / a.row.decided || b.row.decided - a.row.decided)[0]?.remedy;
  const failingHere = (remedy: string) => board.some(row => row.remedy === remedy && row.decided >= 3 && row.cleared * 2 < row.decided);
  return best(board, row => row.decided >= 3 && row.cleared === row.decided) ??
    best(portal, row => row.decided >= 20 && row.cleared * 10 >= row.decided * 9 && !failingHere(row.remedy)) ?? null;
}
