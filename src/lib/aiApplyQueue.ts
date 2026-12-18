export function isAiApplyQueueEnabled(): boolean {
  return process.env.BROWSER_WORKER_QUEUE_ENABLED === "true" && process.env.AI_APPLY_QUEUE_ENABLED === "true";
}
