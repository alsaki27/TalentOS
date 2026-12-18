export function clearancePair(questions: string[]) {
  const status = questions.filter(q => /^do you hold a current, active dod or ic security clearance\?(?: note:|$)/i.test(q));
  const level = questions.filter(q => /^if you hold an active dod or ic security clearance, what level\?$/i.test(q));
  if (status.length === 1 && level.length === 1) return [status[0], level[0]] as const;
}

export function clearanceConsistency(status: unknown, level: unknown) {
  if (typeof status !== "string" || typeof level !== "string") return;
  const active = status.trim().toLowerCase();
  const tier = level.trim().toLowerCase();
  if (!["yes", "no"].includes(active) ||
      !["none", "secret", "top secret", "top secret/sci", "ts/sci poly"].includes(tier)) return;
  return (active === "yes") === (tier !== "none");
}

export const clearanceGuidance = "Check both answers with the candidate. Yes requires an active clearance level. No goes with None. If the saved answers conflict, correct only the wrong one. Repeating the same pair will not restart the worker.";
