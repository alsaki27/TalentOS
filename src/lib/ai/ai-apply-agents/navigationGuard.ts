const CONTINUE_ALLOWLIST = /\b(?:next|continue|save and continue|review)\b/i;
const SUBMIT_DENYLIST = /\b(?:submit|apply|send|finish|complete application|confirm)\b/i;

/** Fail-closed label check shared by the server response guard and worker contract tests. */
export function isSafeNavigatorContinue(label: string): boolean {
  const normalized = label.normalize("NFKC").replace(/\s+/g, " ").trim();
  return normalized.length > 0 && normalized.length <= 120 &&
    CONTINUE_ALLOWLIST.test(normalized) && !SUBMIT_DENYLIST.test(normalized);
}

export function isNavigatorSubmitLikeLabel(label: string): boolean {
  return SUBMIT_DENYLIST.test(label.normalize("NFKC").replace(/\s+/g, " ").trim());
}
