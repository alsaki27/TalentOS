// Shared contract for the Pilot readiness checklist on /automation.
// Nothing here carries secrets, emails or environment values; only the names
// of environment variables, counts, and candidate names and ids.

export type ReadinessStatus = "pass" | "fail" | "unknown";

export interface ReadinessCheck {
  /** Stable identifier, for example "schema" or "candidate:<uuid>:worker". */
  id: string;
  label: string;
  status: ReadinessStatus;
  /** What was found, in one plain sentence. */
  detail: string;
  /** What to do about it, in one plain sentence. Empty text is never returned. */
  fix: string;
}

export interface PilotReadiness {
  generatedAt: string;
  /** True only when every check passes. */
  ready: boolean;
  summary: { pass: number; fail: number; unknown: number };
  checks: ReadinessCheck[];
}
