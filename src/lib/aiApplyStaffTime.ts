import { isApplicationFactUuid } from "./candidateApplicationFacts";

export type StaffInterval = { id: string; runId: string; start: number; end: number };

export function validInterval(input: unknown, now = Date.now()): input is StaffInterval {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(k => !["id","runId","start","end"].includes(k))) return false;
  const { id, runId, start, end } = input as StaffInterval;
  return isApplicationFactUuid(id) && isApplicationFactUuid(runId) &&
    Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end &&
    end - start <= 45000 && start >= now - 300000 && end <= now + 5000;
}

// Measure gaps between nearby interactions. Never extrapolate time after the last input.
export function activityClock(save: (start: number, end: number) => void) {
  let first: number | null = null, last = 0;
  function stop() {
    if (first !== null) save(first, last);
    first = null;
  }
  return {
    stop,
    touch(now: number) {
      if (first !== null && (now < last || now - last >= 30000)) stop();
      if (first !== null && now - first > 45000) {
        stop();
        first = last;
      }
      first ??= now;
      last = now;
    },
  };
}
