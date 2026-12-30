// Read via to_jsonb so an older schema retains the existing behavior during rollout.
export function labProfileEnabled(worker: string, candidate: string) {
  const controls = "(to_jsonb(" + worker + ")->'lab_controls')";
  return `(COALESCE(${controls}->>'paused','false')='false' AND
    COALESCE(${controls}->'profiles'->(${candidate}::text)->>'state','active')='active')`;
}
export const labCapacity = "LEAST(max_ai_apply_concurrent_jobs,COALESCE((to_jsonb(browser_worker_queue_workers)->'lab_controls'->>'limit')::integer,5))";

// Routing an idle preparation profile should not require every other browser
// on the same machine to be idle. The serialized lease transaction still
// enforces the actual cap and per-candidate exclusion after routing.
export function labPreparationSlot(worker: string) {
  const cap = `LEAST(COALESCE((to_jsonb(${worker})->>'max_ai_apply_concurrent_jobs')::integer,1),
    COALESCE((to_jsonb(${worker})->'lab_controls'->>'limit')::integer,5))`;
  return `(SELECT count(*) < ${cap} AND count(*) FILTER (WHERE active.queue_lane IS DISTINCT FROM 'ai_apply')=0
    FROM browser_worker_queue_jobs active WHERE active.worker_id=${worker}.id AND active.status='leased')`;
}

export function labPreparationProfileFree(worker: string, candidate: string) {
  return `NOT EXISTS (SELECT FROM browser_worker_queue_jobs occupied
    WHERE occupied.worker_id=${worker}.id AND occupied.status='leased' AND occupied.candidate_id=${candidate})`;
}

// A dedicated candidate must have one enabled registration, independent of
// which PC is online or supports the target site. Never pick a PC by UUID.
export function enabledLabCount(candidate: string) {
  return `(SELECT count(*)::int FROM browser_worker_queue_workers registered
    WHERE registered.revoked_at IS NULL AND ${candidate}=ANY(registered.advertised_candidate_ids)
      AND ${labProfileEnabled("registered",candidate)})`;
}
