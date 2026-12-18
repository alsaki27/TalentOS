// Deployment policy for the Cloudflare entry point. A runtime kill switch
// or a lower runtime budget takes precedence over the approved ceilings.
export function applyNavigatorRuntime(env: Record<string, unknown>, policy: string) {
  const enabled = policy === "suggest-3x5" && env?.AI_APPLY_AGENTS_ENABLED === "true" &&
    env?.AI_APPLY_ATS_PREPARATION_ENABLED === "true" &&
    (env.TALENTOS_FORM_NAVIGATOR_ENABLED === undefined || env.TALENTOS_FORM_NAVIGATOR_ENABLED === "true");
  const rounds = env?.TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS ?? "3";
  const minutes = env?.TALENTOS_FORM_NAVIGATOR_MAX_MINUTES ?? "5";
  process.env.TALENTOS_FORM_NAVIGATOR_ENABLED = enabled ? "true" : "false";
  process.env.TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS =
    enabled && typeof rounds === "string" && /^[1-3]$/.test(rounds) ? rounds : "0";
  process.env.TALENTOS_FORM_NAVIGATOR_MAX_MINUTES =
    enabled && typeof minutes === "string" && /^[1-5]$/.test(minutes) ? minutes : "0";
}
