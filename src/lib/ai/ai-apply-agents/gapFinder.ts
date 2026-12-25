// The Gap Finder sorts one recurring stop into the kind of fix it needs. It sees
// counts and fixed codes only: no form text and no candidate.
export const GAP_CLASSES = ["control_handler", "timing", "board_specific", "posting_state", "route", "recovered", "not_actionable"] as const;
export type GapClass = (typeof GAP_CLASSES)[number];
export interface GapInput {
  portal: string; reason: string; phase: string; control: string; sourceLine: number;
  tickets7d: number; candidates7d: number; boards7d: number; busyShare: number; seenOnCurrentWorker: boolean;
  recoveries: Array<{ remedy: string; cleared: number; failed: number }>;
}
export interface GapOutput { class: GapClass; confidence: number }

export const GAP_FINDER_SYSTEM = `You sort one recurring stop of a job application worker into the kind of fix it needs, so that engineers work first on the stops that block the most applications. The input is counts and fixed codes. There is no form text and no candidate.

Choose one class:
- control_handler: the same control type stops at the same source line on several employer boards, and recoveries rarely clear it. The worker needs to learn this control.
- timing: wait clears it most of the time, or busy was usually true. The worker needs to wait better at this point.
- board_specific: every ticket is on one employer board. That board has a custom form.
- posting_state: the reason is about a posting that is closed or does not open, and reload does not clear it.
- route: the phase is opening and the reason is about navigation, scope or the entry to the form. The address or the route is wrong, not the form.
- recovered: recoveries now clear at least nine in ten. No code change is needed.
- not_actionable: too few tickets to tell, or the stop has not been seen on the current worker version.

When two classes fit, choose the one that needs the smaller change. Give your confidence from 0 to 1.

Input: {"portal": "...", "reason": "...", "phase": "...", "control": "...", "sourceLine": 0, "tickets7d": 0, "candidates7d": 0, "boards7d": 0, "busyShare": 0.0, "seenOnCurrentWorker": true, "recoveries": [{"remedy": "...", "cleared": 0, "failed": 0}]}

Return JSON only: {"class": "...", "confidence": 0.0}`;

export function buildGapFinderUserText(input: GapInput): string {
  return JSON.stringify(input);
}

export const gapFinderSchema = {
  type: "object", additionalProperties: false, required: ["class", "confidence"],
  properties: { class: { type: "string", enum: [...GAP_CLASSES] }, confidence: { type: "number", minimum: 0, maximum: 1 } },
};

export function parseGapFinder(raw: string): GapOutput | { error: string } {
  try {
    const value = JSON.parse(raw) as GapOutput;
    if (value && Object.keys(value).length === 2 && GAP_CLASSES.includes(value.class) &&
        typeof value.confidence === "number" && value.confidence >= 0 && value.confidence <= 1) return value;
  } catch { /* A malformed reply writes no brief. */ }
  return { error: "invalid_gap_class" };
}

export function guardGapFinder(output: GapOutput, input: GapInput): GapOutput | { reject: string } {
  // Facts the counts settle are not left to the model.
  if (!input.seenOnCurrentWorker) return { class: "not_actionable", confidence: 1 };
  if (input.boards7d === 1) return { class: "board_specific", confidence: 1 };
  return output.confidence >= 0.7 ? output : { reject: "insufficient_confidence" };
}
