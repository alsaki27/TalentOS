// Read via to_jsonb so an older schema retains the existing behavior during rollout.
export function labProfileEnabled(worker: string, candidate: string) {
  const controls = "(to_jsonb(" + worker + ")->'lab_controls')";
  return `(COALESCE(${controls}->>'paused','false')='false' AND
    COALESCE(${controls}->'profiles'->(${candidate}::text)->>'state','active')='active')`;
}
export const labCapacity = "LEAST(max_ai_apply_concurrent_jobs,COALESCE((to_jsonb(browser_worker_queue_workers)->'lab_controls'->>'limit')::integer,5))";
