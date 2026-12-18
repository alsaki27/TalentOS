import type { AgentGuardResult, AgentParseResult } from "./runAiApplyAgent";

/** Aggregated workstation health only. Never include candidate, application, page, or answer data. */
export interface LabDigestWorkstation {
  workstationId: string;
  online: boolean;
  activeCount: number;
  capacity: number;
  waitingBrowserHelp: number;
  waitingForAnswer: number;
  readyForAeReview: number;
  parkedCaptcha: number;
  unknownStops: number;
  oldestWaitMinutes: number;
}

export interface LabDigestInput {
  snapshotAt: string;
  workstations: LabDigestWorkstation[];
}

export interface LabDigestOutput {
  summary: string;
  priorityOrder: string[];
}

export const LAB_DIGEST_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "priorityOrder"],
  properties: {
    summary: { type: "string", minLength: 1, maxLength: 240 },
    priorityOrder: {
      type: "array", maxItems: 50, uniqueItems: true,
      items: { type: "string", minLength: 1, maxLength: 64 },
    },
  },
} as const;

const STATION_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

export function parseLabDigestOutput(raw: string): AgentParseResult<LabDigestOutput> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { error: "invalid_json" }; }
  if (!isRecord(value) || !hasExactKeys(value, ["summary", "priorityOrder"]) ||
      typeof value.summary !== "string" || !value.summary.trim() || value.summary.length > 240 ||
      !Array.isArray(value.priorityOrder) || value.priorityOrder.length > 50 ||
      value.priorityOrder.some((id) => typeof id !== "string" || !STATION_ID.test(id)) ||
      new Set(value.priorityOrder).size !== value.priorityOrder.length) return { error: "invalid_shape" };
  return { summary: value.summary.trim(), priorityOrder: value.priorityOrder as string[] };
}

/**
 * Treat the model's ordering as advisory but require it to preserve every deterministic
 * AE-attention station. Exact IDs and station data come from the server snapshot.
 */
export function guardLabDigest(output: LabDigestOutput, input: LabDigestInput): AgentGuardResult<LabDigestOutput> {
  if (!isValidInput(input) || !output || typeof output.summary !== "string" ||
      output.summary.length > 240 || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(output.summary) ||
      /https?:\/\/\S+/i.test(output.summary) || /\b(?:\+?\d[\d ().-]{7,}\d)\b/.test(output.summary)) {
    return { reject: "invalid_or_sensitive_digest" };
  }
  const attentionIds = new Set(input.workstations.filter(needsAeAttention).map((station) => station.workstationId));
  if (output.priorityOrder.length !== attentionIds.size ||
      output.priorityOrder.some((id) => !attentionIds.has(id))) return { reject: "attention_inventory_mismatch" };

  // Persist only deterministic aggregate prose. The model's free-text summary is
  // deliberately discarded so hallucinated names or claims can never reach the desk.
  return { summary: summarizeCounts(input), priorityOrder: [...output.priorityOrder] };
}

export function buildLabDigestSystemPrompt(): string {
  return [
    "Summarize an aggregated AI Apply lab workstation snapshot for the AE team.",
    "Input contains workstation IDs and counts only; do not infer people, tickets, or candidate details.",
    "Return strict JSON with a short operational summary and priorityOrder containing every and only workstation ID that needs AE attention.",
    "Prioritize CAPTCHA/browser help, then unknown stops, then answer-needed, then final review; use oldest wait to break ties.",
    "Never claim an application was submitted, and never suggest clicking Apply.",
  ].join(" ");
}

export function buildLabDigestUserText(input: LabDigestInput): string {
  if (!isValidInput(input)) throw new Error("invalid_lab_digest_input");
  return JSON.stringify({
    snapshotAt: input.snapshotAt,
    workstations: input.workstations.map((station) => ({
      workstationId: station.workstationId,
      online: station.online,
      activeCount: station.activeCount,
      capacity: station.capacity,
      waitingBrowserHelp: station.waitingBrowserHelp,
      waitingForAnswer: station.waitingForAnswer,
      readyForAeReview: station.readyForAeReview,
      parkedCaptcha: station.parkedCaptcha,
      unknownStops: station.unknownStops,
      oldestWaitMinutes: station.oldestWaitMinutes,
    })),
  });
}

export function isValidLabDigestInput(input: LabDigestInput): boolean {
  return isValidInput(input);
}

function needsAeAttention(station: LabDigestWorkstation): boolean {
  return station.waitingBrowserHelp > 0 || station.parkedCaptcha > 0 || station.waitingForAnswer > 0 ||
    station.readyForAeReview > 0 || station.unknownStops > 0 ||
    (!station.online && station.activeCount > 0) ||
    (station.oldestWaitMinutes >= 15 && station.activeCount > 0);
}

function summarizeCounts(input: LabDigestInput): string {
  const sum = (pick: (station: LabDigestWorkstation) => number) => input.workstations.reduce((total, station) => total + pick(station), 0);
  const attention = input.workstations.filter(needsAeAttention).length;
  const offlineActive = input.workstations.filter((station) => !station.online && station.activeCount > 0).length;
  return `AE attention: ${attention} workstations; browser help ${sum((station) => station.waitingBrowserHelp)}; parked CAPTCHA ${sum((station) => station.parkedCaptcha)}; answers ${sum((station) => station.waitingForAnswer)}; final review ${sum((station) => station.readyForAeReview)}; unknown stops ${sum((station) => station.unknownStops)}; offline active ${offlineActive}.`;
}

function isValidInput(input: LabDigestInput): boolean {
  if (!input || typeof input.snapshotAt !== "string" || !Number.isFinite(Date.parse(input.snapshotAt)) ||
      !Array.isArray(input.workstations) || input.workstations.length > 50) return false;
  const seen = new Set<string>();
  return input.workstations.every((station) => {
    if (!station || typeof station.workstationId !== "string" || !STATION_ID.test(station.workstationId) ||
        seen.has(station.workstationId) || typeof station.online !== "boolean" ||
        !validInteger(station.activeCount, 0, 100) || !validInteger(station.capacity, 1, 100) ||
        station.activeCount > station.capacity ||
        !validInteger(station.waitingBrowserHelp, 0, 100) || !validInteger(station.waitingForAnswer, 0, 100) ||
        !validInteger(station.readyForAeReview, 0, 100) || !validInteger(station.parkedCaptcha, 0, 100) ||
        !validInteger(station.unknownStops, 0, 100) || !validInteger(station.oldestWaitMinutes, 0, 10080)) return false;
    seen.add(station.workstationId);
    return true;
  });
}

function validInteger(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}
